import { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { api } from "../services/api";
import { useAuth } from "./AuthContext";
import { playNotificationSound } from "../utils/notificationSound";
import {
    initNativePushNotifications,
    teardownNativePushNotifications,
    syncAndroidMessageChannels,
    openAndroidNotificationSettings,
} from "../services/nativePushNotifications";

const NotificationContext = createContext(null);

const DEFAULT_PREFS = {
    new_messages: true,
    incoming_calls: true,
    missed_calls: true,
    group_messages: true,
    message_preview: true,
    sound: "chime",
    push_enabled: true,
};

function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}

export function NotificationProvider({ children }) {
    const { isAuthenticated } = useAuth();

    const [preferences, setPreferences] = useState(() => {
        try {
            const saved = localStorage.getItem("chattly_notif_prefs");
            return saved ? { ...DEFAULT_PREFS, ...JSON.parse(saved) } : DEFAULT_PREFS;
        } catch {
            return DEFAULT_PREFS;
        }
    });
    const [pushPermission, setPushPermission] = useState(() =>
        typeof Notification !== "undefined" ? Notification.permission : "unsupported"
    );
    const [pushSubscribed, setPushSubscribed] = useState(false);
    const [nativePushPermission, setNativePushPermission] = useState("prompt");
    const [nativeNotificationTarget, setNativeNotificationTarget] = useState(null);
    const [toasts, setToasts] = useState([]);
    const prefsRef = useRef(preferences);
    const pushSubscribedRef = useRef(pushSubscribed);

    useEffect(() => {
        pushSubscribedRef.current = pushSubscribed;
    }, [pushSubscribed]);

    useEffect(() => {
        prefsRef.current = preferences;
        try {
            localStorage.setItem("chattly_notif_prefs", JSON.stringify(preferences));
        } catch {
            // ignore
        }
    }, [preferences]);

    const pushSupported =
        typeof window !== "undefined" &&
        !Capacitor.isNativePlatform() &&
        "Notification" in window &&
        "serviceWorker" in navigator &&
        "PushManager" in window;

    const addToast = useCallback((toast) => {
        const id = `nt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        setToasts((prev) => [{ id, ...toast }, ...prev].slice(0, 3));
        setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== id));
        }, 4500);
    }, []);

    const dismissToast = useCallback((id) => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
    }, []);

    // Load preferences from backend on auth
    useEffect(() => {
        if (!isAuthenticated) return;
        api.get("/notifications/preferences")
            .then((res) => {
                if (res.data) setPreferences((prev) => ({ ...prev, ...res.data }));
            })
            .catch(() => {});
    }, [isAuthenticated]);

    const syncServiceWorkerSubscription = useCallback(async () => {
        if (!pushSupported || !isAuthenticated) return false;
        if (Notification.permission !== "granted") return false;

        try {
            const registration = await navigator.serviceWorker.register("/sw.js");
            await navigator.serviceWorker.ready;

            let subscription = await registration.pushManager.getSubscription();
            if (!subscription) {
                const res = await api.get("/notifications/vapid-public-key");
                const publicKey = res.data?.publicKey;
                if (!publicKey) return false;

                subscription = await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(publicKey),
                });
            }

            const subJson = subscription.toJSON();
            await api.post("/notifications/subscribe", {
                endpoint: subJson.endpoint,
                keys: subJson.keys,
            });
            setPushSubscribed(true);
            return true;
        } catch (err) {
            console.warn("Push subscription setup failed:", err);
            return false;
        }
    }, [pushSupported, isAuthenticated]);

    // Auto-sync Web Push subscription on browsers when permission already granted
    useEffect(() => {
        if (isAuthenticated && pushSupported && Notification.permission === "granted" && preferences.push_enabled) {
            syncServiceWorkerSubscription();
        }
    }, [isAuthenticated, pushSupported, preferences.push_enabled, syncServiceWorkerSubscription]);

    // Initialize native Capacitor PushNotifications (Android notification bar & lock screen)
    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return;
        if (!isAuthenticated) {
            teardownNativePushNotifications();
            return;
        }

        let cancelled = false;
        initNativePushNotifications({
            showPreview: prefsRef.current.message_preview !== false,
            onToken: async (token) => {
                if (cancelled || !token) return;
                try {
                    await api.post("/notifications/fcm-token", {
                        token,
                        platform: Capacitor.getPlatform(),
                    });
                } catch {
                    // ignore token sync errors
                }
            },
            onNotificationTap: (target) => {
                if (!cancelled && target) {
                    setNativeNotificationTarget(target);
                }
            },
        }).then((res) => {
            if (!cancelled && res?.permission) {
                setNativePushPermission(res.permission);
            }
        });

        return () => {
            cancelled = true;
            teardownNativePushNotifications();
        };
    }, [isAuthenticated]);

    // Sync Android NotificationChannel lock-screen visibility when message_preview preference changes
    useEffect(() => {
        if (Capacitor.isNativePlatform()) {
            syncAndroidMessageChannels({ showPreview: preferences.message_preview !== false });
        }
    }, [preferences.message_preview]);

    const clearNativeNotificationTarget = useCallback(() => setNativeNotificationTarget(null), []);
    const openNativeNotificationSettings = useCallback((channelId) => openAndroidNotificationSettings(channelId), []);

    const updatePreferences = useCallback(async (patch) => {
        const prev = prefsRef.current;
        const next = { ...prev, ...patch };
        setPreferences(next);
        try {
            const res = await api.patch("/notifications/preferences", patch);
            if (res.data) setPreferences((p) => ({ ...p, ...res.data }));
        } catch (err) {
            setPreferences(prev);
            throw err;
        }
    }, []);

    const enablePushNotifications = useCallback(async () => {
        if (!pushSupported) {
            throw new Error("Push notifications are not supported in this browser");
        }
        const permission = await Notification.requestPermission();
        setPushPermission(permission);
        if (permission !== "granted") {
            throw new Error("Notification permission was denied");
        }
        await updatePreferences({ push_enabled: true });
        await syncServiceWorkerSubscription();
        return true;
    }, [pushSupported, updatePreferences, syncServiceWorkerSubscription]);

    const disablePushNotifications = useCallback(async () => {
        await updatePreferences({ push_enabled: false });
        if (pushSupported) {
            try {
                const reg = await navigator.serviceWorker.getRegistration("/sw.js");
                const sub = await reg?.pushManager?.getSubscription();
                if (sub) {
                    const endpoint = sub.endpoint;
                    await sub.unsubscribe();
                    await api.post("/notifications/unsubscribe", { endpoint });
                }
            } catch {
                // ignore
            }
        }
        setPushSubscribed(false);
    }, [pushSupported, updatePreferences]);

    const showBrowserNotification = useCallback((title, body, tag) => {
        if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
        try {
            const n = new Notification(title, {
                body,
                icon: "/chattly_logo.jpg",
                tag,
            });
            n.onclick = () => {
                window.focus();
                n.close();
            };
        } catch {
            // Some browsers require ServiceWorkerRegistration.showNotification
            navigator.serviceWorker?.getRegistration("/sw.js").then((reg) => {
                reg?.showNotification(title, { body, icon: "/chattly_logo.jpg", tag });
            });
        }
    }, []);

    const notifyNewMessage = useCallback(
        (message, chat, { silentVisual = false } = {}) => {
            const prefs = prefsRef.current;
            const isGroup = Boolean(chat?.is_group);
            if (isGroup && prefs.group_messages === false) return;
            if (!isGroup && prefs.new_messages === false) return;
            if (chat?.is_muted) return;

            playNotificationSound(prefs.sound);

            if (silentVisual) return;

            const senderTitle = message.sender_name || chat?.partner_name || "New message";
            const rawText = message.content
                ? message.content
                : message.attachments?.length
                  ? "Sent an attachment"
                  : "New message";
            const body = prefs.message_preview ? rawText : "New message";

            if (document.hidden) {
                // When Web Push is active, sw.js displays the OS notification cleanly (even if JS is suspended)
                if (!pushSubscribedRef.current || prefs.push_enabled === false) {
                    showBrowserNotification(senderTitle, body, `chattly-new_messages-${message.chat_id}`);
                }
            } else {
                addToast({
                    type: isGroup ? "group" : "message",
                    title: senderTitle,
                    body,
                    chatId: message.chat_id,
                });
            }
        },
        [addToast, showBrowserNotification]
    );

    const notifyIncomingCall = useCallback(
        ({ callerName, callType = "video", chatId }) => {
            const prefs = prefsRef.current;
            if (prefs.incoming_calls === false) return;
            const title = callerName || "Incoming Call";
            const body = `Incoming ${callType === "voice" ? "voice" : "video"} call`;
            if (document.hidden && (!pushSubscribedRef.current || prefs.push_enabled === false)) {
                showBrowserNotification(title, body, `chattly-incoming_calls-${chatId}`);
            }
        },
        [showBrowserNotification]
    );

    const notifyMissedCall = useCallback(
        ({ callerName, callType = "video", chatId }) => {
            const prefs = prefsRef.current;
            if (prefs.missed_calls === false) return;

            playNotificationSound(prefs.sound);
            const title = "Missed Call";
            const body = callerName
                ? `Missed ${callType} call from ${callerName}`
                : `You missed a ${callType} call`;

            if (document.hidden) {
                if (!pushSubscribedRef.current || prefs.push_enabled === false) {
                    showBrowserNotification(title, body, `chattly-missed_calls-${chatId}`);
                }
            } else {
                addToast({
                    type: "missed_call",
                    title,
                    body,
                    chatId,
                });
            }
        },
        [addToast, showBrowserNotification]
    );

    return (
        <NotificationContext.Provider
            value={{
                preferences,
                pushSupported,
                pushPermission,
                pushSubscribed,
                nativePushPermission,
                nativeNotificationTarget,
                clearNativeNotificationTarget,
                openNativeNotificationSettings,
                toasts,
                dismissToast,
                updatePreferences,
                enablePushNotifications,
                disablePushNotifications,
                notifyNewMessage,
                notifyIncomingCall,
                notifyMissedCall,
            }}
        >
            {children}
        </NotificationContext.Provider>
    );
}

export function useNotifications() {
    const ctx = useContext(NotificationContext);
    if (!ctx) throw new Error("useNotifications must be used within NotificationProvider");
    return ctx;
}
