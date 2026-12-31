import { createContext, useEffect, useRef, useState, useCallback, useMemo } from "react";
import { registerPlugin } from "@capacitor/core";
import { getSocket } from "../services/socket";
import { api } from "../services/api";
import { useAuth } from "./AuthContext";
import { useNotifications } from "./NotificationContext";
import { playCallRingtoneBurst } from "../utils/notificationSound";
import {
    CallEndReason,
    isNativePlatform,
    isNativeAndroid,
    getNativePlatformName,
    initNativeCallKit,
    teardownNativeCallKit,
    bringAppToForeground,
    reportNativeOutgoingCall,
    reportNativeCallActive,
    reportNativeEndCall,
    checkAndroidFullScreenIntent,
    openAndroidFullScreenIntentSettings,
    setNativeCallSpeaker,
} from "../services/nativeCallKit";

const VideoCallContext = createContext(null);
const VideoCallMetricsContext = createContext(null);
export { VideoCallContext, VideoCallMetricsContext };

const ChattlySettings = registerPlugin("ChattlySettings");

function buildIceServers() {
    const servers = [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun2.l.google.com:19302" },
    ];
    const turnUrl = import.meta.env.VITE_TURN_URL;
    if (turnUrl) {
        servers.push({
            urls: turnUrl,
            username: import.meta.env.VITE_TURN_USERNAME || undefined,
            credential: import.meta.env.VITE_TURN_CREDENTIAL || undefined,
        });
    }
    return servers;
}

export function VideoCallProvider({ children }) {
    const { isAuthenticated, user } = useAuth();
    const { preferences, notifyIncomingCall, notifyMissedCall } = useNotifications();
    const notifyIncomingRef = useRef(notifyIncomingCall);
    const notifyMissedRef = useRef(notifyMissedCall);
    const prefsRef = useRef(preferences);
    const userRef = useRef(user);

    useEffect(() => {
        notifyIncomingRef.current = notifyIncomingCall;
        notifyMissedRef.current = notifyMissedCall;
        prefsRef.current = preferences;
        userRef.current = user;
    }, [notifyIncomingCall, notifyMissedCall, preferences, user]);

    // Reactively discover the socket
    const [socket, setSocket] = useState(null);
    const socketRef = useRef(null);

    useEffect(() => {
        const check = () => {
            const s = getSocket();
            if (s && s !== socketRef.current) {
                socketRef.current = s;
                setSocket(s);
            } else if (!s && socketRef.current) {
                socketRef.current = null;
                setSocket(null);
            }
        };

        check();
        const interval = setInterval(check, 400);
        return () => clearInterval(interval);
    }, []);

    const peerRef = useRef(null);
    const chatIdRef = useRef(null);
    const localStreamRef = useRef(null);
    const iceCandidateQueue = useRef([]);
    const callTypeRef = useRef("video");
    const facingModeRef = useRef("user");
    const switchingCameraRef = useRef(false);
    const statsIntervalRef = useRef(null);
    const isInitiatorRef = useRef(false);

    // Call state
    const [incomingCall, setIncomingCall] = useState(null);
    const [localStream, setLocalStream] = useState(null);
    const [remoteStream, setRemoteStream] = useState(null);
    const [callActive, setCallActive] = useState(false);
    const [callStatus, setCallStatus] = useState("idle"); // idle | calling | ringing | connecting | active | reconnecting
    const [callType, setCallType] = useState("video"); // voice | video
    const [callPartner, setCallPartner] = useState(null); // { name, avatar }
    const [callStartedAt, setCallStartedAt] = useState(null);
    const [connectionQuality, setConnectionQuality] = useState({ label: "Good", level: 3, rttMs: null });
    const [missedCallNotice, setMissedCallNotice] = useState(null);
    const [callError, setCallError] = useState(null);
    const [mediaPermissionHelp, setMediaPermissionHelp] = useState(null); // { message, micState, camState }
    const [acceptingCall, setAcceptingCall] = useState(false);
    const [activeCallChatId, setActiveCallChatId] = useState(null);
    const [nativeCallNavigation, setNativeCallNavigation] = useState(null);
    const [fcmRegistered, setFcmRegistered] = useState(false);
    const [fullScreenIntentAllowed, setFullScreenIntentAllowed] = useState(true);
    const isAcceptingCallRef = useRef(false);
    const callAttemptIdRef = useRef(0);
    const activeNativeCallIdRef = useRef(null);

    // Media & device controls
    const [isVideoEnabled, setIsVideoEnabled] = useState(true);
    const [isAudioEnabled, setIsAudioEnabled] = useState(true);
    const [facingMode, setFacingMode] = useState("user");
    const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
    const [audioOutputDevices, setAudioOutputDevices] = useState([]);
    const [selectedAudioOutputId, setSelectedAudioOutputId] = useState("");
    const [isSpeakerOn, setIsSpeakerOn] = useState(true);
    const isSpeakerOnRef = useRef(true);

    const applyNativeAudioRoute = useCallback(async (speaker) => {
        if (!isNativeAndroid()) return null;
        const desired = Boolean(speaker);
        await setNativeCallSpeaker({
            callId: activeNativeCallIdRef.current,
            speaker: desired,
        });
        try {
            const res = await ChattlySettings.setAudioRoute({ speaker: desired });
            if (typeof res?.speakerOn === "boolean") {
                return res.speakerOn;
            }
        } catch (err) {
            console.warn("Native setAudioRoute failed:", err);
        }
        return null;
    }, []);

    const resetNativeAudioRoute = useCallback(async () => {
        if (!isNativeAndroid()) return;
        try {
            await ChattlySettings.resetAudioRoute();
        } catch {
            // ignore
        }
    }, []);

    // Call history (FR-75)
    const [callHistory, setCallHistory] = useState([]);
    const [loadingHistory, setLoadingHistory] = useState(false);

    useEffect(() => {
        localStreamRef.current = localStream;
    }, [localStream]);

    useEffect(() => {
        callTypeRef.current = callType;
    }, [callType]);

    // Enumerate cameras and audio output devices
    const refreshDevices = useCallback(async () => {
        if (!navigator.mediaDevices?.enumerateDevices) return;
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoInputs = devices.filter((d) => d.kind === "videoinput");
            const audioOutputs = devices.filter((d) => d.kind === "audiooutput");
            setHasMultipleCameras(videoInputs.length > 1);
            setAudioOutputDevices(audioOutputs);
            if (audioOutputs.length > 0 && !selectedAudioOutputId) {
                setSelectedAudioOutputId(audioOutputs[0].deviceId);
            }
        } catch {
            // ignore permission errors before call
        }
    }, [selectedAudioOutputId]);

    useEffect(() => {
        refreshDevices();
    }, [refreshDevices]);

    const loadCallHistory = useCallback(async () => {
        if (!isAuthenticated) return;
        setLoadingHistory(true);
        try {
            const res = await api.get("/calls");
            setCallHistory(res.data || []);
        } catch (err) {
            console.error("Failed to load call history:", err);
        } finally {
            setLoadingHistory(false);
        }
    }, [isAuthenticated]);

    useEffect(() => {
        if (isAuthenticated) {
            loadCallHistory();
        } else {
            setCallHistory([]);
        }
    }, [isAuthenticated, loadCallHistory]);

    const deleteCallLog = useCallback(async (callId) => {
        try {
            await api.delete(`/calls/${callId}`);
            setCallHistory((prev) => prev.filter((c) => c.id !== callId));
        } catch (err) {
            console.error("Failed to delete call log:", err);
        }
    }, []);

    const startDurationTimer = useCallback(() => {
        setCallStartedAt((prev) => prev ?? Date.now());
    }, []);

    const stopTimers = useCallback(() => {
        if (statsIntervalRef.current) {
            clearInterval(statsIntervalRef.current);
            statsIntervalRef.current = null;
        }
    }, []);

    // -----------------------
    // Cleanup helper
    // -----------------------
    const cleanupCall = useCallback((nativeEndReason = CallEndReason.RemoteEnded) => {
        stopTimers();
        if (activeNativeCallIdRef.current) {
            const cId = activeNativeCallIdRef.current;
            activeNativeCallIdRef.current = null;
            reportNativeEndCall(cId, nativeEndReason);
        }
        if (peerRef.current) {
            try {
                peerRef.current.close();
            } catch {
                /* ignore */
            }
            peerRef.current = null;
        }

        const stream = localStreamRef.current;
        if (stream) {
            stream.getTracks().forEach((track) => track.stop());
        }

        iceCandidateQueue.current = [];
        localStreamRef.current = null;
        isInitiatorRef.current = false;
        setLocalStream(null);
        setRemoteStream(null);
        setCallActive(false);
        setCallStatus("idle");
        setCallStartedAt(null);
        setConnectionQuality({ label: "Good", level: 3, rttMs: null });
        setIsVideoEnabled(true);
        setIsAudioEnabled(true);
        setFacingMode("user");
        facingModeRef.current = "user";
        setIsSpeakerOn(true);
        isSpeakerOnRef.current = true;
        resetNativeAudioRoute();
        chatIdRef.current = null;
        callAttemptIdRef.current += 1;
        setActiveCallChatId(null);
        isAcceptingCallRef.current = false;
        setAcceptingCall(false);
        setIncomingCall(null);
    }, [stopTimers, resetNativeAudioRoute]);

    // Ensure Socket.IO is connected (recovering if mobile browser paused WS during permission sheet)
    const ensureSocketReady = useCallback(() => {
        const sock = socketRef.current || getSocket();
        if (!sock) {
            return Promise.reject(new Error("Not connected to server"));
        }
        socketRef.current = sock;
        if (sock.connected) {
            return Promise.resolve(sock);
        }
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                sock.off("connect", onConnect);
                reject(new Error("Connection lost. Please check your network and try again."));
            }, 6000);
            const onConnect = () => {
                clearTimeout(timeout);
                sock.off("connect", onConnect);
                resolve(sock);
            };
            sock.on("connect", onConnect);
            sock.connect();
        });
    }, []);

    const checkMediaPermissions = useCallback(async () => {
        const result = { mic: "unknown", cam: "unknown" };
        if (!navigator.permissions?.query) return result;
        try {
            const micPerm = await navigator.permissions.query({ name: "microphone" });
            result.mic = micPerm.state;
        } catch {
            // Safari/older browsers may not support permissions.query for microphone
        }
        try {
            const camPerm = await navigator.permissions.query({ name: "camera" });
            result.cam = camPerm.state;
        } catch {
            // ignore
        }
        return result;
    }, []);

    // -----------------------
    // Get Camera + Mic (respects voice vs video call, with constraint & single-device fallbacks)
    // -----------------------
    const getMedia = useCallback(
        async (type = "video") => {
            if (!window.isSecureContext) {
                throw new Error("Camera & microphone require HTTPS (use your Vercel URL or localhost).");
            }
            if (!navigator.mediaDevices?.getUserMedia) {
                throw new Error("This browser does not support camera/microphone access.");
            }
            const wantVideo = type === "video";
            let stream = null;
            let actualVideo = wantVideo;

            const attempts = wantVideo
                ? [
                      { audio: true, video: { facingMode: facingModeRef.current } },
                      { audio: true, video: true },
                      { audio: true, video: false },
                      { audio: false, video: true },
                  ]
                : [{ audio: true, video: false }];

            let lastErr = null;
            for (const constraints of attempts) {
                try {
                    stream = await navigator.mediaDevices.getUserMedia(constraints);
                    actualVideo = Boolean(constraints.video) && stream.getVideoTracks().length > 0;
                    lastErr = null;
                    break;
                } catch (err) {
                    lastErr = err;
                    // If user/browser explicitly denied BOTH or this is the last attempt, try next fallback if video-only/audio-only might work
                    if (err?.name === "SecurityError") break;
                }
            }

            if (!stream) {
                throw lastErr || new Error("Could not access microphone or camera.");
            }

            setMediaPermissionHelp(null);
            setLocalStream(stream);
            localStreamRef.current = stream;
            setIsVideoEnabled(actualVideo && stream.getVideoTracks().length > 0);
            setIsAudioEnabled(stream.getAudioTracks().length > 0);
            refreshDevices();
            return stream;
        },
        [refreshDevices]
    );

    // Trigger ICE restart on temporary network interruption (FR-73)
    const triggerIceRestart = useCallback(async () => {
        const peer = peerRef.current;
        const sock = socketRef.current;
        if (!peer || !sock || !chatIdRef.current) return;
        if (peer.signalingState !== "stable") return;

        try {
            console.log("Triggering ICE restart for chatId:", chatIdRef.current);
            const offer = await peer.createOffer({ iceRestart: true });
            await peer.setLocalDescription(offer);
            sock.emit("webrtc_offer", {
                chatId: chatIdRef.current,
                offer: peer.localDescription,
                isIceRestart: true,
            });
        } catch (err) {
            console.error("ICE restart failed:", err);
        }
    }, []);

    // Poll WebRTC stats for connection quality (FR-74)
    const startStatsPolling = useCallback((peer) => {
        if (statsIntervalRef.current) clearInterval(statsIntervalRef.current);
        statsIntervalRef.current = setInterval(async () => {
            if (!peer || peer.connectionState === "closed") return;
            try {
                const stats = await peer.getStats();
                let rttMs = null;
                let packetsLost = 0;
                let packetsReceived = 0;

                stats.forEach((report) => {
                    if (
                        report.type === "candidate-pair" &&
                        (report.state === "succeeded" || report.nominated) &&
                        typeof report.currentRoundTripTime === "number"
                    ) {
                        rttMs = Math.round(report.currentRoundTripTime * 1000);
                    }
                    if (report.type === "inbound-rtp" && !report.isRemote) {
                        packetsLost += report.packetsLost || 0;
                        packetsReceived += report.packetsReceived || 0;
                    }
                });

                const totalPackets = packetsLost + packetsReceived;
                const lossRatio = totalPackets > 0 ? packetsLost / totalPackets : 0;

                let quality = { label: "Excellent", level: 4, rttMs };
                if ((rttMs !== null && rttMs > 350) || lossRatio > 0.08) {
                    quality = { label: "Poor", level: 1, rttMs };
                } else if ((rttMs !== null && rttMs > 180) || lossRatio > 0.03) {
                    quality = { label: "Fair", level: 2, rttMs };
                } else if ((rttMs !== null && rttMs > 80) || lossRatio > 0.01) {
                    quality = { label: "Good", level: 3, rttMs };
                }
                setConnectionQuality((prev) =>
                    prev.label === quality.label && prev.level === quality.level && prev.rttMs === quality.rttMs
                        ? prev
                        : quality
                );
            } catch {
                // ignore stats errors
            }
        }, 2000);
    }, []);

    // -----------------------
    // Create Peer Connection
    // -----------------------
    const createPeer = useCallback(() => {
        if (peerRef.current) {
            try {
                peerRef.current.close();
            } catch {
                /* ignore */
            }
        }

        const peer = new RTCPeerConnection({
            iceServers: buildIceServers(),
        });

        peer.ontrack = (event) => {
            if (event.streams && event.streams[0]) {
                setRemoteStream(event.streams[0]);
            } else {
                setRemoteStream((prev) => {
                    const next = prev ? new MediaStream(prev.getTracks()) : new MediaStream();
                    next.addTrack(event.track);
                    return next;
                });
            }
        };

        peer.onicecandidate = (event) => {
            if (event.candidate) {
                const sock = socketRef.current;
                if (sock) {
                    sock.emit("webrtc_ice_candidate", {
                        chatId: chatIdRef.current,
                        candidate: event.candidate,
                    });
                }
            }
        };

        peer.oniceconnectionstatechange = () => {
            const state = peer.iceConnectionState;
            console.log("ICE connection state:", state);
            if (state === "connected" || state === "completed") {
                setCallStatus("active");
                setCallActive(true);
                startDurationTimer();
                startStatsPolling(peer);
                const sock = socketRef.current;
                if (sock && chatIdRef.current) {
                    sock.emit("call_connected", { chatId: chatIdRef.current });
                }
            } else if (state === "disconnected") {
                setCallStatus("reconnecting");
                setConnectionQuality({ label: "Poor", level: 1, rttMs: null });
                if (isInitiatorRef.current) {
                    setTimeout(() => {
                        if (peerRef.current === peer && peer.iceConnectionState === "disconnected") {
                            triggerIceRestart();
                        }
                    }, 2000);
                }
            } else if (state === "failed") {
                setCallStatus("reconnecting");
                if (isInitiatorRef.current) {
                    triggerIceRestart();
                }
            }
        };

        peer.onconnectionstatechange = () => {
            console.log("Peer connection state:", peer.connectionState);
            if (peer.connectionState === "connected") {
                setCallStatus("active");
                setCallActive(true);
                startDurationTimer();
                startStatsPolling(peer);
            }
        };

        peerRef.current = peer;
        return peer;
    }, [startDurationTimer, startStatsPolling, triggerIceRestart]);

    // -----------------------
    // Start Call (Caller — acquires media BEFORE ringing partner)
    // -----------------------
    const startCall = useCallback(
        async (chatId, type = "video", partnerMeta = null) => {
            const normalizedType = type === "voice" ? "voice" : "video";
            const attemptId = ++callAttemptIdRef.current;
            setCallError(null);
            chatIdRef.current = chatId;
            setActiveCallChatId(chatId);
            isInitiatorRef.current = true;
            callTypeRef.current = normalizedType;
            setCallType(normalizedType);
            setCallPartner(partnerMeta);
            setCallStartedAt(null);
            setCallStatus("calling");
            const defaultSpeaker = normalizedType !== "voice";
            isSpeakerOnRef.current = defaultSpeaker;
            setIsSpeakerOn(defaultSpeaker);
            applyNativeAudioRoute(defaultSpeaker);

            try {
                // Acquire media immediately inside the user click handler so browser preserves user activation
                const stream = await getMedia(normalizedType);
                if (callAttemptIdRef.current !== attemptId || !chatIdRef.current) {
                    stream.getTracks().forEach((t) => t.stop());
                    return false;
                }
                const sock = await ensureSocketReady();
                if (callAttemptIdRef.current !== attemptId || !chatIdRef.current) {
                    stream.getTracks().forEach((t) => t.stop());
                    return false;
                }
                sock.emit("join_chat", chatId);
                sock.emit("call_user", { chatId, callType: normalizedType });
                return true;
            } catch (err) {
                console.error("Cannot start call:", err);
                const perms = await checkMediaPermissions();
                const isDenied =
                    err?.name === "NotAllowedError" ||
                    err?.name === "PermissionDeniedError" ||
                    perms.mic === "denied" ||
                    (normalizedType === "video" && perms.cam === "denied");
                const msg = isDenied
                    ? "Camera/microphone access is blocked in your browser."
                    : err?.message || `Could not access mic/camera (${err?.name || "error"}).`;
                setCallError(msg);
                setMediaPermissionHelp({
                    message: msg,
                    errorName: err?.name || "Error",
                    micState: perms.mic,
                    camState: perms.cam,
                    isSecure: window.isSecureContext,
                    callType: normalizedType,
                });
                cleanupCall();
                return false;
            }
        },
        [ensureSocketReady, getMedia, checkMediaPermissions, cleanupCall, applyNativeAudioRoute]
    );

    // -----------------------
    // Caller creates WebRTC offer after callee accepts
    // -----------------------
    const initiateWebRTC = useCallback(async () => {
        try {
            setCallStatus("connecting");
            const stream = localStreamRef.current || (await getMedia(callTypeRef.current));
            const peer = createPeer();

            stream.getTracks().forEach((track) => {
                peer.addTrack(track, stream);
            });

            const offer = await peer.createOffer();
            await peer.setLocalDescription(offer);

            const sock = await ensureSocketReady();
            sock.emit("webrtc_offer", {
                chatId: chatIdRef.current,
                offer: peer.localDescription,
            });

            setCallActive(true);
        } catch (err) {
            console.error("Error in initiateWebRTC:", err);
            const currentChatId = chatIdRef.current;
            const sock = socketRef.current || getSocket();
            if (currentChatId && sock?.connected) {
                sock.emit("end_call", { chatId: currentChatId });
            }
            setCallError(err?.message || "Failed to connect call.");
            cleanupCall();
        }
    }, [getMedia, createPeer, ensureSocketReady, cleanupCall]);

    // -----------------------
    // Accept Call (Callee) — acquires media & ensures socket BEFORE notifying caller
    // -----------------------
    const acceptCall = useCallback(async () => {
        if (!incomingCall || isAcceptingCallRef.current) return false;
        isAcceptingCallRef.current = true;
        setAcceptingCall(true);
        setCallError(null);

        const targetChatId = incomingCall.chatId;
        const type = incomingCall.callType === "voice" ? "voice" : "video";
        const attemptId = ++callAttemptIdRef.current;

        try {
            chatIdRef.current = targetChatId;
            setActiveCallChatId(targetChatId);
            isInitiatorRef.current = false;
            callTypeRef.current = type;
            setCallType(type);
            setCallPartner({
                name: incomingCall.callerName || "Friend",
                avatar: incomingCall.callerAvatar || null,
            });
            setCallStartedAt(null);
            setCallStatus("connecting");
            const defaultSpeaker = type !== "voice";
            isSpeakerOnRef.current = defaultSpeaker;
            setIsSpeakerOn(defaultSpeaker);
            applyNativeAudioRoute(defaultSpeaker);

            // 1. Acquire camera/mic permission while still on incoming call UI
            const stream = await getMedia(type);
            if (callAttemptIdRef.current !== attemptId || !chatIdRef.current) {
                stream.getTracks().forEach((t) => t.stop());
                isAcceptingCallRef.current = false;
                setAcceptingCall(false);
                return false;
            }

            // 2. Ensure socket is connected (in case OS permission sheet paused WS)
            const sock = await ensureSocketReady();
            if (callAttemptIdRef.current !== attemptId || !chatIdRef.current) {
                stream.getTracks().forEach((t) => t.stop());
                isAcceptingCallRef.current = false;
                setAcceptingCall(false);
                return false;
            }

            // 3. Create peer & attach local tracks BEFORE emitting call_accepted
            const peer = createPeer();
            stream.getTracks().forEach((track) => {
                peer.addTrack(track, stream);
            });

            sock.emit("join_chat", targetChatId);
            sock.emit("call_accepted", { chatId: targetChatId });

            if (incomingCall.callId) {
                activeNativeCallIdRef.current = incomingCall.callId;
                reportNativeCallActive(incomingCall.callId);
                const routeTarget = type === "video" ? true : isSpeakerOnRef.current;
                setTimeout(() => applyNativeAudioRoute(routeTarget), 300);
            }

            setIncomingCall(null);
            setCallActive(true);
            isAcceptingCallRef.current = false;
            setAcceptingCall(false);
            return true;
        } catch (err) {
            console.error("Error accepting call:", err);
            const perms = await checkMediaPermissions();
            const isDenied =
                err?.name === "NotAllowedError" ||
                err?.name === "PermissionDeniedError" ||
                perms.mic === "denied" ||
                (type === "video" && perms.cam === "denied");
            const msg = isDenied
                ? "Camera/microphone access is blocked in your browser. Allow permission in your browser bar and tap Retry."
                : err?.message || `Could not access mic/camera (${err?.name || "error"}).`;
            setCallError(msg);
            setMediaPermissionHelp({
                message: msg,
                errorName: err?.name || "Error",
                micState: perms.mic,
                camState: perms.cam,
                isSecure: window.isSecureContext,
                callType: type,
                isIncoming: true,
            });
            // Keep incomingCall open so the user can allow permission and tap Accept/Retry, or tap Decline!
            isAcceptingCallRef.current = false;
            setAcceptingCall(false);
            setCallStatus("ringing");
            chatIdRef.current = null;
            return false;
        }
    }, [incomingCall, getMedia, ensureSocketReady, createPeer, checkMediaPermissions, applyNativeAudioRoute]);

    // Accept an incoming call triggered natively via FCM + CallKit (even on cold start)
    const acceptNativeCall = useCallback(
        async ({ callId, chatId, hasVideo, callerName }) => {
            if (!chatId || isAcceptingCallRef.current) return false;
            isAcceptingCallRef.current = true;
            setAcceptingCall(true);
            setCallError(null);
            activeNativeCallIdRef.current = callId || null;

            const type = hasVideo ? "video" : "voice";
            const attemptId = ++callAttemptIdRef.current;

            try {
                // Verify call session is still alive on backend (in case caller hung up during cold start)
                const checkRes = await api.get(`/calls/active/${chatId}`).catch(() => null);
                const isStillActive = checkRes?.data?.active;
                const resolvedType =
                    checkRes?.data?.session?.callType === "voice"
                        ? "voice"
                        : checkRes?.data?.session?.callType === "video"
                          ? "video"
                          : type;

                if (checkRes && !isStillActive) {
                    if (callId) reportNativeEndCall(callId, CallEndReason.Missed);
                    activeNativeCallIdRef.current = null;
                    isAcceptingCallRef.current = false;
                    setAcceptingCall(false);
                    setCallError("Call already ended.");
                    return false;
                }

                await bringAppToForeground();

                chatIdRef.current = Number(chatId);
                setActiveCallChatId(Number(chatId));
                isInitiatorRef.current = false;
                callTypeRef.current = resolvedType;
                setCallType(resolvedType);
                setCallPartner({
                    name: callerName || incomingCall?.callerName || "Friend",
                    avatar: incomingCall?.callerAvatar || null,
                });
                setCallStartedAt(null);
                setCallStatus("connecting");
                const defaultSpeaker = resolvedType !== "voice";
                isSpeakerOnRef.current = defaultSpeaker;
                setIsSpeakerOn(defaultSpeaker);
                applyNativeAudioRoute(defaultSpeaker);

                const stream = await getMedia(resolvedType);
                if (callAttemptIdRef.current !== attemptId || !chatIdRef.current) {
                    stream.getTracks().forEach((t) => t.stop());
                    isAcceptingCallRef.current = false;
                    setAcceptingCall(false);
                    return false;
                }

                const sock = await ensureSocketReady();
                if (callAttemptIdRef.current !== attemptId || !chatIdRef.current) {
                    stream.getTracks().forEach((t) => t.stop());
                    isAcceptingCallRef.current = false;
                    setAcceptingCall(false);
                    return false;
                }

                const peer = createPeer();
                stream.getTracks().forEach((track) => peer.addTrack(track, stream));

                sock.emit("join_chat", Number(chatId));
                sock.emit("call_accepted", { chatId: Number(chatId) });

                if (callId) {
                    reportNativeCallActive(callId);
                    const routeTarget = resolvedType === "video" ? true : isSpeakerOnRef.current;
                    setTimeout(() => applyNativeAudioRoute(routeTarget), 300);
                }

                setIncomingCall(null);
                setCallActive(true);
                setNativeCallNavigation({
                    chatId: Number(chatId),
                    partnerName: callerName || incomingCall?.callerName || "Friend",
                    partnerAvatar: incomingCall?.callerAvatar || null,
                    callType: resolvedType,
                });
                isAcceptingCallRef.current = false;
                setAcceptingCall(false);
                return true;
            } catch (err) {
                console.error("Error accepting native CallKit call:", err);
                if (callId) reportNativeEndCall(callId, CallEndReason.Failed);
                activeNativeCallIdRef.current = null;
                isAcceptingCallRef.current = false;
                setAcceptingCall(false);
                setCallStatus("idle");
                chatIdRef.current = null;
                setCallError(err?.message || "Could not start call audio/video.");
                return false;
            }
        },
        [incomingCall, getMedia, ensureSocketReady, createPeer, applyNativeAudioRoute]
    );

    const rejectNativeCall = useCallback(async ({ callId, chatId }) => {
        if (callId) reportNativeEndCall(callId, CallEndReason.DeclinedElsewhere);
        if (activeNativeCallIdRef.current === callId) activeNativeCallIdRef.current = null;
        setIncomingCall(null);
        setCallStatus("idle");
        if (chatId) {
            const sock = socketRef.current;
            if (sock?.connected) {
                sock.emit("call_rejected", { chatId: Number(chatId) });
            } else {
                await api.post(`/calls/${chatId}/reject`).catch(() => {});
            }
        }
    }, []);

    // -----------------------
    // Reject Call
    // -----------------------
    const rejectCall = useCallback(() => {
        setMediaPermissionHelp(null);
        setCallError(null);
        if (!incomingCall) return;
        if (incomingCall.callId) {
            reportNativeEndCall(incomingCall.callId, CallEndReason.DeclinedElsewhere);
        }
        activeNativeCallIdRef.current = null;
        const sock = socketRef.current;
        if (sock) {
            sock.emit("call_rejected", { chatId: incomingCall.chatId });
        } else {
            api.post(`/calls/${incomingCall.chatId}/reject`).catch(() => {});
        }
        setIncomingCall(null);
        setCallStatus("idle");
    }, [incomingCall]);

    // -----------------------
    // End Call
    // -----------------------
    const endCall = useCallback(() => {
        const currentChatId = chatIdRef.current;
        cleanupCall(null);
        const sock = socketRef.current;
        if (currentChatId && sock) {
            sock.emit("end_call", { chatId: currentChatId });
        }
    }, [cleanupCall]);

    // -----------------------
    // Toggle Video (FR-67)
    // -----------------------
    const toggleVideo = useCallback(async () => {
        const stream = localStreamRef.current;
        if (!stream) return;
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
            videoTrack.enabled = !videoTrack.enabled;
            setIsVideoEnabled(videoTrack.enabled);
        } else if (callTypeRef.current === "video") {
            // Re-acquire video if missing
            try {
                const vStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facingModeRef.current } });
                const newTrack = vStream.getVideoTracks()[0];
                if (newTrack) {
                    stream.addTrack(newTrack);
                    peerRef.current?.addTrack(newTrack, stream);
                    setIsVideoEnabled(true);
                }
            } catch (err) {
                console.error("Failed to enable camera:", err);
            }
        }
    }, []);

    // -----------------------
    // Toggle Audio (FR-66)
    // -----------------------
    const toggleAudio = useCallback(() => {
        const stream = localStreamRef.current;
        if (!stream) return;
        const audioTrack = stream.getAudioTracks()[0];
        if (audioTrack) {
            audioTrack.enabled = !audioTrack.enabled;
            setIsAudioEnabled(audioTrack.enabled);
        }
    }, []);

    // -----------------------
    // Switch Front & Rear Camera (FR-68)
    // -----------------------
    const switchCamera = useCallback(async () => {
        const stream = localStreamRef.current;
        if (!stream || callTypeRef.current !== "video" || switchingCameraRef.current) return;

        switchingCameraRef.current = true;
        const prevFacing = facingModeRef.current;
        const nextFacing = prevFacing === "user" ? "environment" : "user";
        const oldTrack = stream.getVideoTracks()[0];
        const oldDeviceId = oldTrack?.getSettings?.().deviceId || "";
        const audioTracks = stream.getAudioTracks();
        const peer = peerRef.current;
        const videoSender =
            peer?.getSenders?.().find((s) => s.track?.kind === "video") ||
            peer?.getTransceivers?.().find(
                (t) => t.sender && (t.sender.track?.kind === "video" || t.receiver?.track?.kind === "video")
            )?.sender ||
            null;

        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

        let cams = [];
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            cams = devices.filter((d) => d.kind === "videoinput" && d.deviceId);
        } catch {
            cams = [];
        }

        const getOrderedCandidates = (targetFacing, avoidId) => {
            const wantBack = targetFacing === "environment";
            const others = cams.filter((d) => d.deviceId !== avoidId);
            const score = (d) => {
                const label = (d.label || "").toLowerCase();
                if (/depth|ir|tof|bokeh|macro/.test(label)) return 50;
                const matchesFacing = wantBack
                    ? /back|rear|environment/.test(label)
                    : /front|user|selfie/.test(label);
                const matches0 = /\b0\b/.test(label);
                if (matchesFacing && matches0) return 0;
                if (matchesFacing) return 1;
                return 10;
            };
            return [...others].sort((a, b) => score(a) - score(b));
        };

        const tryAcquire = async (constraints, { rejectSameAsPrev = true } = {}) => {
            for (let attempt = 0; attempt < 2; attempt += 1) {
                try {
                    const s = await navigator.mediaDevices.getUserMedia(constraints);
                    const track = s.getVideoTracks()[0];
                    if (!track) {
                        s.getTracks().forEach((t) => t.stop());
                        return null;
                    }
                    const settings = track.getSettings?.() || {};
                    const isSameDevice = oldDeviceId && settings.deviceId && settings.deviceId === oldDeviceId;
                    const isSameFacing = settings.facingMode && settings.facingMode === prevFacing;
                    if (rejectSameAsPrev && cams.length > 1 && (isSameDevice || isSameFacing)) {
                        s.getTracks().forEach((t) => t.stop());
                        return null;
                    }
                    return s;
                } catch (err) {
                    const transientBusy = err?.name === "NotReadableError" || err?.name === "AbortError";
                    if (attempt === 0 && transientBusy) {
                        await sleep(240);
                        continue;
                    }
                    return null;
                }
            }
            return null;
        };

        const acquireForFacing = async (targetFacing, avoidId, requireDifferent) => {
            const candidates = getOrderedCandidates(targetFacing, avoidId);
            const strategyList = [
                { video: { facingMode: { exact: targetFacing } }, audio: false },
                ...candidates.map((d) => ({ video: { deviceId: { exact: d.deviceId } }, audio: false })),
                { video: { facingMode: { ideal: targetFacing } }, audio: false },
            ];
            for (const constraints of strategyList) {
                const s = await tryAcquire(constraints, { rejectSameAsPrev: requireDifferent });
                if (s) return s;
            }
            return null;
        };

        try {
            // Detach video preview & stop active track so Android Camera2 HAL fully releases hardware before opening other lens
            if (oldTrack) {
                setLocalStream(new MediaStream(audioTracks));
                oldTrack.stop();
                stream.removeTrack(oldTrack);
                await sleep(180);
            }

            let newVideoStream = await acquireForFacing(nextFacing, oldDeviceId, true);
            let targetFacingUsed = nextFacing;

            // If switching failed (e.g. only 1 physical camera or hardware lock), restore previous camera
            if (!newVideoStream) {
                targetFacingUsed = prevFacing;
                if (cams.length <= 1) {
                    setCallError("Only one camera available on this device.");
                } else {
                    setCallError("Could not switch to rear camera — restoring camera.");
                }
                newVideoStream =
                    (oldDeviceId ? await tryAcquire({ video: { deviceId: { exact: oldDeviceId } }, audio: false }, { rejectSameAsPrev: false }) : null) ||
                    (await acquireForFacing(prevFacing, "", false)) ||
                    (await tryAcquire({ video: true, audio: false }, { rejectSameAsPrev: false }));
            }

            const newTrack = newVideoStream?.getVideoTracks?.()[0];
            if (!newTrack) return;

            newTrack.enabled = isVideoEnabled;

            if (videoSender) {
                await videoSender.replaceTrack(newTrack);
            }

            const updatedStream = new MediaStream([...audioTracks, newTrack]);
            if (!videoSender && peer) {
                peer.addTrack(newTrack, updatedStream);
            }

            localStreamRef.current = updatedStream;
            setLocalStream(updatedStream);

            const reportedFacing = newTrack.getSettings?.().facingMode;
            const resolvedFacing =
                reportedFacing === "user" || reportedFacing === "environment"
                    ? reportedFacing
                    : targetFacingUsed;

            facingModeRef.current = resolvedFacing;
            setFacingMode(resolvedFacing);
            refreshDevices();
        } catch (err) {
            console.error("Failed to switch camera:", err);
        } finally {
            switchingCameraRef.current = false;
        }
    }, [isVideoEnabled, refreshDevices]);

    // -----------------------
    // Switch Audio Output (Speaker / Earpiece for Voice Calls; Video Calls locked to Loudspeaker)
    // -----------------------
    useEffect(() => {
        if (!isNativeAndroid()) return undefined;
        if (callStatus !== "connecting" && callStatus !== "active") return undefined;

        const targetSpeaker = callTypeRef.current === "video" ? true : isSpeakerOnRef.current;
        if (callTypeRef.current === "video") {
            isSpeakerOnRef.current = true;
            setIsSpeakerOn(true);
        }

        // Enforce route immediately and after WebRTC/Chromium AudioManager finishes initializing playback
        applyNativeAudioRoute(targetSpeaker);
        const t1 = setTimeout(() => applyNativeAudioRoute(callTypeRef.current === "video" ? true : isSpeakerOnRef.current), 400);
        const t2 = setTimeout(() => applyNativeAudioRoute(callTypeRef.current === "video" ? true : isSpeakerOnRef.current), 1200);
        const t3 = setTimeout(() => applyNativeAudioRoute(callTypeRef.current === "video" ? true : isSpeakerOnRef.current), 2400);
        return () => {
            clearTimeout(t1);
            clearTimeout(t2);
            clearTimeout(t3);
        };
    }, [callStatus, remoteStream, callType, applyNativeAudioRoute]);

    const toggleSpeakerMode = useCallback(async () => {
        // Video calls always remain on loudspeaker
        if (callTypeRef.current === "video") {
            isSpeakerOnRef.current = true;
            setIsSpeakerOn(true);
            await applyNativeAudioRoute(true);
            return;
        }

        const next = !isSpeakerOnRef.current;
        isSpeakerOnRef.current = next;
        setIsSpeakerOn(next);

        if (isNativeAndroid()) {
            const actual = await applyNativeAudioRoute(next);
            if (typeof actual === "boolean") {
                isSpeakerOnRef.current = actual;
                setIsSpeakerOn(actual);
            }
            return;
        }

        if (audioOutputDevices.length > 1) {
            const idx = audioOutputDevices.findIndex((d) => d.deviceId === selectedAudioOutputId);
            const nextDevice = audioOutputDevices[(idx + 1) % audioOutputDevices.length];
            if (nextDevice) setSelectedAudioOutputId(nextDevice.deviceId);
        } else {
            const supportsSinkId =
                typeof HTMLMediaElement !== "undefined" &&
                typeof HTMLMediaElement.prototype.setSinkId === "function";
            if (!supportsSinkId) {
                setCallError("Browser controls speaker/earpiece routing on web. Install Android app or use phone audio panel.");
            }
        }
    }, [audioOutputDevices, selectedAudioOutputId, applyNativeAudioRoute]);

    const selectAudioOutput = useCallback((deviceId) => {
        setSelectedAudioOutputId(deviceId);
    }, []);

    const initiateWebRTCRef = useRef(initiateWebRTC);
    useEffect(() => {
        initiateWebRTCRef.current = initiateWebRTC;
    }, [initiateWebRTC]);

    // -----------------------
    // Socket Events
    // -----------------------
    useEffect(() => {
        if (!socket) return;

        const isFromSelf = (from) =>
            from !== undefined && from !== null && userRef.current?.id !== undefined && Number(from) === Number(userRef.current.id);

        const onIncomingCall = ({ from, chatId, callType: type = "video", callId = null }) => {
            if (isFromSelf(from)) return;
            const normalizedType = type === "voice" ? "voice" : "video";
            if (callId) activeNativeCallIdRef.current = callId;
            setIncomingCall({
                chatId,
                from,
                callId,
                callType: normalizedType,
                callerName: null,
                callerAvatar: null,
            });
            setCallStatus("ringing");
            socket.emit("call_ringing_ack", { chatId });
            notifyIncomingRef.current?.({ chatId, callType: normalizedType });
        };

        const onCallRinging = ({ callId = null } = {}) => {
            if (callId && !activeNativeCallIdRef.current) {
                activeNativeCallIdRef.current = callId;
                reportNativeOutgoingCall({
                    callId,
                    calleeName: "Friend",
                    hasVideo: callTypeRef.current === "video",
                });
                const routeTarget = callTypeRef.current === "video" ? true : isSpeakerOnRef.current;
                setTimeout(() => applyNativeAudioRoute(routeTarget), 250);
            }
            setCallStatus((prev) => (prev === "calling" ? "ringing" : prev));
        };

        const onCallAccepted = ({ from } = {}) => {
            if (isFromSelf(from)) return;
            if (activeNativeCallIdRef.current) {
                reportNativeCallActive(activeNativeCallIdRef.current);
                const routeTarget = callTypeRef.current === "video" ? true : isSpeakerOnRef.current;
                setTimeout(() => applyNativeAudioRoute(routeTarget), 250);
            }
            initiateWebRTCRef.current();
        };

        const onCallRejected = (payload) => {
            if (isFromSelf(payload?.from)) return;
            if (payload?.reason === "media_error") {
                setCallError("Partner could not access camera or microphone.");
            } else {
                setCallError("Call declined.");
            }
            cleanupCall();
        };

        const onCallMissed = ({ chatId, callType: type, from }) => {
            if (isFromSelf(from)) return;
            const normalizedType = type || "video";
            setMissedCallNotice({
                chatId,
                callType: normalizedType,
                timestamp: new Date().toISOString(),
            });
            notifyMissedRef.current?.({ chatId, callType: normalizedType });
            cleanupCall();
        };

        const onPeerReconnecting = ({ userId } = {}) => {
            if (isFromSelf(userId)) return;
            setCallStatus("reconnecting");
        };

        const onPeerReconnected = ({ userId } = {}) => {
            if (isFromSelf(userId)) return;
            if (isInitiatorRef.current) {
                triggerIceRestart();
            }
        };

        const onWebrtcOffer = async ({ from, offer, chatId }) => {
            if (isFromSelf(from)) return;
            const peer = peerRef.current;
            if (!peer) return;
            try {
                await peer.setRemoteDescription(new RTCSessionDescription(offer));

                while (iceCandidateQueue.current.length > 0) {
                    const candidate = iceCandidateQueue.current.shift();
                    try {
                        await peer.addIceCandidate(candidate);
                    } catch (e) {
                        console.error("Error adding queued ICE candidate:", e);
                    }
                }

                const answer = await peer.createAnswer();
                await peer.setLocalDescription(answer);

                const sock = socketRef.current;
                if (sock) {
                    sock.emit("webrtc_answer", {
                        chatId: chatId || chatIdRef.current,
                        answer: peer.localDescription,
                    });
                }
            } catch (e) {
                console.error("Error handling WebRTC offer:", e);
            }
        };

        const onWebrtcAnswer = async ({ from, answer }) => {
            if (isFromSelf(from)) return;
            const peer = peerRef.current;
            if (!peer) return;
            try {
                await peer.setRemoteDescription(new RTCSessionDescription(answer));

                while (iceCandidateQueue.current.length > 0) {
                    const candidate = iceCandidateQueue.current.shift();
                    try {
                        await peer.addIceCandidate(candidate);
                    } catch (e) {
                        console.error("Error adding queued ICE candidate:", e);
                    }
                }
            } catch (e) {
                console.error("Error handling WebRTC answer:", e);
            }
        };

        const onIceCandidate = async ({ from, candidate }) => {
            if (isFromSelf(from)) return;
            const peer = peerRef.current;
            if (!peer) return;
            if (!peer.remoteDescription || !peer.remoteDescription.type) {
                iceCandidateQueue.current.push(candidate);
                return;
            }
            try {
                await peer.addIceCandidate(candidate);
            } catch (e) {
                console.error("Error adding ICE candidate:", e);
            }
        };

        const onCallEnded = ({ from } = {}) => {
            if (isFromSelf(from)) return;
            cleanupCall();
        };

        const onCallHistoryUpdated = (log) => {
            if (!log) return;
            loadCallHistory();
        };

        socket.on("incoming_call", onIncomingCall);
        socket.on("call_ringing", onCallRinging);
        socket.on("call_accepted", onCallAccepted);
        socket.on("call_rejected", onCallRejected);
        socket.on("call_missed", onCallMissed);
        socket.on("peer_reconnecting", onPeerReconnecting);
        socket.on("peer_reconnected", onPeerReconnected);
        socket.on("webrtc_offer", onWebrtcOffer);
        socket.on("webrtc_answer", onWebrtcAnswer);
        socket.on("webrtc_ice_candidate", onIceCandidate);
        socket.on("call_ended", onCallEnded);
        socket.on("call_history_updated", onCallHistoryUpdated);

        return () => {
            socket.off("incoming_call", onIncomingCall);
            socket.off("call_ringing", onCallRinging);
            socket.off("call_accepted", onCallAccepted);
            socket.off("call_rejected", onCallRejected);
            socket.off("call_missed", onCallMissed);
            socket.off("peer_reconnecting", onPeerReconnecting);
            socket.off("peer_reconnected", onPeerReconnected);
            socket.off("webrtc_offer", onWebrtcOffer);
            socket.off("webrtc_answer", onWebrtcAnswer);
            socket.off("webrtc_ice_candidate", onIceCandidate);
            socket.off("call_ended", onCallEnded);
            socket.off("call_history_updated", onCallHistoryUpdated);
        };
    }, [socket, cleanupCall, triggerIceRestart, loadCallHistory, applyNativeAudioRoute]);

    // Ringtone loop while incomingCall is ringing (FR-113)
    useEffect(() => {
        if (!incomingCall || prefsRef.current?.incoming_calls === false) return;
        playCallRingtoneBurst();
        const interval = setInterval(() => {
            if (prefsRef.current?.incoming_calls !== false) {
                playCallRingtoneBurst();
            }
        }, 2200);
        return () => clearInterval(interval);
    }, [incomingCall]);

    const acceptNativeCallRef = useRef(acceptNativeCall);
    const rejectNativeCallRef = useRef(rejectNativeCall);
    const endCallRef = useRef(endCall);
    useEffect(() => {
        acceptNativeCallRef.current = acceptNativeCall;
        rejectNativeCallRef.current = rejectNativeCall;
        endCallRef.current = endCall;
    }, [acceptNativeCall, rejectNativeCall, endCall]);

    // Initialize Capacitor CallKit + FCM on native Android/iOS once authenticated
    useEffect(() => {
        if (!isNativePlatform()) return;
        if (!isAuthenticated) {
            teardownNativeCallKit();
            return;
        }

        let cancelled = false;
        initNativeCallKit({
            onToken: async (token) => {
                if (cancelled || !token) return;
                try {
                    await api.post("/notifications/fcm-token", {
                        token,
                        platform: getNativePlatformName(),
                    });
                    if (!cancelled) setFcmRegistered(true);
                } catch (err) {
                    console.warn("Failed to register FCM token:", err?.message);
                }
            },
            onIncomingCall: (data) => {
                if (cancelled || !data?.chatId) return;
                activeNativeCallIdRef.current = data.callId || null;
                setIncomingCall((prev) =>
                    prev && Number(prev.chatId) === Number(data.chatId)
                        ? { ...prev, callId: data.callId || prev.callId }
                        : {
                              chatId: Number(data.chatId),
                              callId: data.callId,
                              callType: data.hasVideo ? "video" : "voice",
                              callerName: data.callerName || "Friend",
                              callerAvatar: null,
                          }
                );
            },
            onAnswered: (data) => {
                if (cancelled) return;
                acceptNativeCallRef.current?.(data);
            },
            onRejected: (data) => {
                if (cancelled) return;
                rejectNativeCallRef.current?.(data);
            },
            onEnded: () => {
                if (cancelled) return;
                endCallRef.current?.();
            },
            onAudioSessionActivated: () => {
                if (cancelled) return;
                const routeTarget = callTypeRef.current === "video" ? true : isSpeakerOnRef.current;
                applyNativeAudioRoute(routeTarget);
            },
        }).then(async () => {
            if (!cancelled && isNativeAndroid()) {
                const allowed = await checkAndroidFullScreenIntent();
                if (!cancelled) setFullScreenIntentAllowed(allowed);
            }
        });

        return () => {
            cancelled = true;
            teardownNativeCallKit();
        };
    }, [isAuthenticated, applyNativeAudioRoute]);

    const clearNativeCallNavigation = useCallback(() => setNativeCallNavigation(null), []);
    const refreshFullScreenIntent = useCallback(async () => {
        const allowed = await checkAndroidFullScreenIntent();
        setFullScreenIntentAllowed(allowed);
        return allowed;
    }, []);
    const openFullScreenSettings = useCallback(() => openAndroidFullScreenIntentSettings(), []);

    const metricsValue = useMemo(
        () => ({ connectionQuality }),
        [connectionQuality]
    );

    const contextValue = useMemo(
        () => ({
            incomingCall,
            setIncomingCall,
            localStream,
            remoteStream,
            callActive,
            callStatus,
            callType,
            callPartner,
            callStartedAt,
            missedCallNotice,
            setMissedCallNotice,
            callError,
            setCallError,
            mediaPermissionHelp,
            setMediaPermissionHelp,
            acceptingCall,
            activeCallChatId,
            nativeCallNavigation,
            clearNativeCallNavigation,
            fcmRegistered,
            fullScreenIntentAllowed,
            refreshFullScreenIntent,
            openFullScreenSettings,
            isVideoEnabled,
            isAudioEnabled,
            facingMode,
            hasMultipleCameras,
            audioOutputDevices,
            selectedAudioOutputId,
            isSpeakerOn,
            callHistory,
            loadingHistory,
            loadCallHistory,
            deleteCallLog,
            startCall,
            acceptCall,
            rejectCall,
            endCall,
            toggleVideo,
            toggleAudio,
            switchCamera,
            toggleSpeakerMode,
            selectAudioOutput,
        }),
        [
            incomingCall,
            localStream,
            remoteStream,
            callActive,
            callStatus,
            callType,
            callPartner,
            callStartedAt,
            missedCallNotice,
            callError,
            mediaPermissionHelp,
            acceptingCall,
            activeCallChatId,
            nativeCallNavigation,
            clearNativeCallNavigation,
            fcmRegistered,
            fullScreenIntentAllowed,
            refreshFullScreenIntent,
            openFullScreenSettings,
            isVideoEnabled,
            isAudioEnabled,
            facingMode,
            hasMultipleCameras,
            audioOutputDevices,
            selectedAudioOutputId,
            isSpeakerOn,
            callHistory,
            loadingHistory,
            loadCallHistory,
            deleteCallLog,
            startCall,
            acceptCall,
            rejectCall,
            endCall,
            toggleVideo,
            toggleAudio,
            switchCamera,
            toggleSpeakerMode,
            selectAudioOutput,
        ]
    );

    return (
        <VideoCallContext.Provider value={contextValue}>
            <VideoCallMetricsContext.Provider value={metricsValue}>
                {children}
            </VideoCallMetricsContext.Provider>
        </VideoCallContext.Provider>
    );
}
