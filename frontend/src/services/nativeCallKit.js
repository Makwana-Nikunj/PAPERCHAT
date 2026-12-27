import { Capacitor } from "@capacitor/core";
import { CallKit, CallEndReason } from "ionic-callkit";

export { CallEndReason };

export function isNativePlatform() {
    return Capacitor.isNativePlatform();
}

export function isNativeAndroid() {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export function getNativePlatformName() {
    return Capacitor.getPlatform();
}

export function parseChatIdFromCallId(callId) {
    if (!callId) return null;
    const str = String(callId);
    const firstPart = str.split("_")[0];
    const num = Number(firstPart);
    return Number.isFinite(num) && num > 0 ? num : null;
}

let initialized = false;
let listenerHandles = [];

export async function teardownNativeCallKit() {
    if (!isNativePlatform()) return;
    for (const h of listenerHandles) {
        try {
            await h.remove();
        } catch {
            // ignore
        }
    }
    listenerHandles = [];
    initialized = false;
    try {
        await CallKit.setAvailable({ available: false });
    } catch {
        // ignore
    }
}

export async function initNativeCallKit({
    onToken,
    onIncomingCall,
    onAnswered,
    onRejected,
    onEnded,
    onAudioSessionActivated,
} = {}) {
    if (!isNativePlatform()) return { supported: false };

    if (initialized) {
        await teardownNativeCallKit();
    }

    const handledAnsweredIds = new Set();
    const handledRejectedIds = new Set();

    const triggerAnswered = (data) => {
        const callId = data?.callId ? String(data.callId) : "";
        if (!callId || handledAnsweredIds.has(callId)) return;
        handledAnsweredIds.add(callId);
        onAnswered?.({
            callId,
            chatId: parseChatIdFromCallId(callId),
            hasVideo: Boolean(data?.hasVideo),
        });
    };

    const triggerRejected = (data) => {
        const callId = data?.callId ? String(data.callId) : "";
        if (!callId || handledRejectedIds.has(callId)) return;
        handledRejectedIds.add(callId);
        onRejected?.({
            callId,
            chatId: parseChatIdFromCallId(callId),
        });
    };

    try {
        // Register listeners BEFORE setup/registerVoipToken so queued cold-start events flush immediately
        listenerHandles.push(
            await CallKit.addListener("voipToken", ({ token }) => {
                if (token) onToken?.(token);
            }),
            await CallKit.addListener("incomingCall", (data) => {
                onIncomingCall?.({
                    ...data,
                    chatId: parseChatIdFromCallId(data?.callId) || Number(data?.payload?.chatId) || null,
                });
            }),
            await CallKit.addListener("callAnswered", (data) => {
                triggerAnswered(data);
            }),
            await CallKit.addListener("callRejected", (data) => {
                triggerRejected(data);
            }),
            await CallKit.addListener("callEnded", (data) => {
                onEnded?.({
                    ...data,
                    chatId: parseChatIdFromCallId(data?.callId),
                });
            }),
            await CallKit.addListener("audioSessionActivated", () => {
                onAudioSessionActivated?.();
            })
        );

        await CallKit.setup({
            appName: "Chattly",
            supportsVideo: true,
            android: {
                selfManaged: true,
                showIncomingCallNotification: true,
                incomingCallScreen: "native",
                vibrate: true,
                canMakeMultipleCalls: false,
                answerReachabilityTimeout: 15000,
                foregroundService: {
                    channelId: "chattly_active_call",
                    channelName: "Active Call",
                    notificationTitle: "Chattly Call in Progress",
                },
            },
        });

        await CallKit.requestPermissions({ permissions: ["microphone", "notifications"] }).catch(() => {});
        await CallKit.setAvailable({ available: true }).catch(() => {});

        if (isNativeAndroid()) {
            await CallKit.setReachable().catch(() => {});
        }

        const tokenRes = await CallKit.registerVoipToken().catch(() => null);
        if (tokenRes?.token) {
            onToken?.(tokenRes.token);
        }

        // Check events queued before JS attached (e.g. answered from lock screen on cold start)
        const initialRes = await CallKit.getInitialEvents().catch(() => ({ events: [] }));
        const events = initialRes?.events || [];
        for (const evt of events) {
            if (evt?.restored) continue;
            if (evt?.name === "callAnswered") {
                triggerAnswered(evt.data);
            } else if (evt?.name === "callRejected") {
                triggerRejected(evt.data);
            } else if (evt?.name === "incomingCall") {
                onIncomingCall?.({
                    ...(evt.data || {}),
                    chatId:
                        parseChatIdFromCallId(evt.data?.callId) ||
                        Number(evt.data?.payload?.chatId) ||
                        null,
                });
            }
        }
        if (events.length > 0) {
            await CallKit.clearInitialEvents().catch(() => {});
        }

        initialized = true;
        return { supported: true };
    } catch (err) {
        console.warn("Failed to initialize CallKit:", err);
        return { supported: false, error: err };
    }
}

export async function bringAppToForeground() {
    if (!isNativeAndroid()) return;
    try {
        await CallKit.backToForeground();
    } catch {
        // ignore
    }
}

export async function reportNativeOutgoingCall({ callId, calleeName, hasVideo = false }) {
    if (!isNativePlatform() || !callId) return;
    try {
        await CallKit.startCall({
            callId: String(callId),
            calleeName: calleeName || "Friend",
            handle: calleeName || "Friend",
            hasVideo: Boolean(hasVideo),
        });
    } catch {
        // ignore
    }
}

export async function reportNativeCallActive(callId) {
    if (!isNativePlatform() || !callId) return;
    try {
        await CallKit.setCallActive({ callId: String(callId) });
    } catch {
        // ignore
    }
}

export async function reportNativeEndCall(callId, reason = null) {
    if (!isNativePlatform() || !callId) return;
    try {
        if (reason !== null) {
            await CallKit.reportEndCall({ callId: String(callId), reason });
        } else {
            await CallKit.endCall({ callId: String(callId) });
        }
    } catch {
        // ignore
    }
}

export async function checkAndroidFullScreenIntent() {
    if (!isNativeAndroid()) return true;
    try {
        const res = await CallKit.canUseFullScreenIntent();
        return res?.value !== false;
    } catch {
        return true;
    }
}

export async function openAndroidFullScreenIntentSettings() {
    if (!isNativeAndroid()) return;
    try {
        await CallKit.openFullScreenIntentSettings();
    } catch {
        // ignore
    }
}

export async function setNativeCallSpeaker({ callId = null, speaker = true } = {}) {
    if (!isNativeAndroid()) return;
    const targetId = callId ? String(callId) : undefined;
    try {
        if (targetId) {
            await CallKit.setAudioRoute({
                callId: targetId,
                route: speaker ? "Speaker" : "Phone",
            }).catch(() => {});
        }
        await CallKit.setSpeaker({
            ...(targetId ? { callId: targetId } : {}),
            on: Boolean(speaker),
        }).catch(() => {});
    } catch {
        // Ignore when no Telecom Connection exists
    }
}
