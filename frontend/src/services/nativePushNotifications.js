import { Capacitor, registerPlugin } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";

const ChattlySettings = registerPlugin("ChattlySettings");

let handles = [];

export function isNativeAndroidPush() {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function syncAndroidMessageChannels({ showPreview = true } = {}) {
    if (!isNativeAndroidPush()) return;
    try {
        await PushNotifications.createChannel({
            id: "chattly_messages",
            name: "Messages",
            description: "New chat messages and missed calls",
            importance: 4, // High: pops up on notification bar & lock screen
            visibility: showPreview ? 1 : 0, // 1 = PUBLIC (full text on lock screen), 0 = PRIVATE
            vibration: true,
            lights: true,
            lightColor: "#25D366",
            sound: "default",
        });

        await PushNotifications.createChannel({
            id: "chattly_messages_silent",
            name: "Silent Messages",
            description: "Message notifications without sound or vibration",
            importance: 3,
            visibility: showPreview ? 1 : 0,
            vibration: false,
            lights: true,
            lightColor: "#25D366",
        });
    } catch (err) {
        console.warn("Failed to sync Android notification channels:", err);
    }
}

export async function teardownNativePushNotifications() {
    if (!Capacitor.isNativePlatform()) return;
    for (const h of handles) {
        try {
            await h.remove();
        } catch {
            // ignore
        }
    }
    handles = [];
}

export async function initNativePushNotifications({
    showPreview = true,
    onToken,
    onNotificationTap,
} = {}) {
    if (!Capacitor.isNativePlatform()) return { supported: false };

    await teardownNativePushNotifications();
    await syncAndroidMessageChannels({ showPreview });

    try {
        handles.push(
            await PushNotifications.addListener("registration", (token) => {
                if (token?.value) onToken?.(token.value);
            }),
            await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
                const chatId = action?.notification?.data?.chatId;
                const url = action?.notification?.data?.url;
                onNotificationTap?.({
                    chatId: chatId ? Number(chatId) : null,
                    url: url || (chatId ? `/home?chat=${chatId}` : "/home"),
                });
            })
        );

        let perm = await PushNotifications.checkPermissions();
        if (perm.receive === "prompt") {
            perm = await PushNotifications.requestPermissions();
        }
        if (perm.receive === "granted") {
            await PushNotifications.register();
            return { supported: true, permission: perm.receive };
        }
        return { supported: true, permission: perm.receive };
    } catch (err) {
        console.warn("Native push notification init failed:", err);
        return { supported: false, error: err };
    }
}

export async function clearDeliveredNativeNotifications() {
    if (!Capacitor.isNativePlatform()) return;
    try {
        await PushNotifications.removeAllDeliveredNotifications();
    } catch {
        // ignore
    }
}

export async function openAndroidNotificationSettings(channelId = "chattly_messages") {
    if (!isNativeAndroidPush()) return;
    try {
        await ChattlySettings.openNotificationSettings({ channelId });
    } catch (err) {
        console.warn("Could not open Android notification settings:", err);
    }
}
