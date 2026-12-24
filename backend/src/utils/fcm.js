import { getApps, initializeApp, cert, applicationDefault } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { sql } from "../db/index.js";
import { getCachedNotificationPrefs, isChatMutedForUser } from "./push.js";
import cache from "./cache.js";

let fcmInitAttempted = false;
let fcmEnabled = false;

function ensureFirebaseApp() {
    if (fcmInitAttempted) return fcmEnabled;
    fcmInitAttempted = true;

    try {
        if (getApps().length > 0) {
            fcmEnabled = true;
            return true;
        }

        const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
        if (rawJson) {
            const parsed = JSON.parse(rawJson);
            initializeApp({ credential: cert(parsed) });
            fcmEnabled = true;
            console.log("[FCM] Firebase Admin initialized from FIREBASE_SERVICE_ACCOUNT_JSON");
            return true;
        }

        if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
            initializeApp({ credential: applicationDefault() });
            fcmEnabled = true;
            console.log("[FCM] Firebase Admin initialized from GOOGLE_APPLICATION_CREDENTIALS");
            return true;
        }

        console.log("[FCM] Firebase credentials not set (FIREBASE_SERVICE_ACCOUNT_JSON / GOOGLE_APPLICATION_CREDENTIALS). Native Android call pushes disabled.");
        return false;
    } catch (err) {
        console.warn("[FCM] Failed to initialize Firebase Admin:", err?.message);
        fcmEnabled = false;
        return false;
    }
}

export function isFcmConfigured() {
    return ensureFirebaseApp();
}

async function getUserFcmTokens(userId) {
    if (!userId) return [];
    const key = `fcm_tokens:${userId}`;
    const cached = cache.get(key);
    if (cached) return cached;

    const rows = await sql`
        SELECT id, token FROM fcm_tokens WHERE user_id = ${userId}
    `;
    cache.set(key, rows, 5 * 60 * 1000);
    return rows;
}

async function sendRawFcmToTokens(userId, rows, buildPayload) {
    const messaging = getMessaging();
    await Promise.all(
        rows.map(async (row) => {
            try {
                await messaging.send(buildPayload(row.token));
            } catch (err) {
                const code = err?.code || "";
                if (
                    code === "messaging/registration-token-not-registered" ||
                    code === "messaging/invalid-registration-token"
                ) {
                    cache.del(`fcm_tokens:${userId}`);
                    await sql`DELETE FROM fcm_tokens WHERE id = ${row.id}`.catch(() => {});
                } else {
                    console.warn("[FCM] Send error:", code || err?.message);
                }
            }
        })
    );
}

async function sendDataOnlyFcmToUser(userId, dataPayload) {
    if (!ensureFirebaseApp()) return;

    const rows = await getUserFcmTokens(userId);
    if (rows.length === 0) return;

    const stringifiedData = {};
    for (const [k, v] of Object.entries(dataPayload || {})) {
        if (v !== undefined && v !== null) {
            stringifiedData[k] = String(v);
        }
    }

    // Data-only high-priority payload (NO notification block) so ionic-callkit wakes killed Android apps
    await sendRawFcmToTokens(userId, rows, (token) => ({
        token,
        android: {
            priority: "high",
            ttl: 30000,
        },
        data: stringifiedData,
    }));
}

export async function sendIncomingCallFcm(
    userId,
    { callId, chatId, callerId, callerName, hasVideo = false }
) {
    try {
        if (!ensureFirebaseApp()) return;
        const rows = await getUserFcmTokens(userId);
        if (rows.length === 0) return;

        const prefs = await getCachedNotificationPrefs(userId);
        if (!prefs || prefs.incoming_calls === false) return;

        await sendDataOnlyFcmToUser(userId, {
            type: "incoming_call",
            callId,
            chatId,
            callerId: callerId || "",
            callerName: callerName || "Chattly User",
            handle: callerName || "Chattly User",
            hasVideo: hasVideo ? "true" : "false",
        });
    } catch (err) {
        console.warn("[FCM] sendIncomingCallFcm failed:", err?.message);
    }
}

export async function sendCallEndedFcm(userId, { callId, chatId }) {
    if (!callId || !ensureFirebaseApp()) return;
    try {
        await sendDataOnlyFcmToUser(userId, {
            type: "call_ended",
            callId,
            chatId: chatId || "",
        });
    } catch (err) {
        console.warn("[FCM] sendCallEndedFcm failed:", err?.message);
    }
}

export async function sendChatNotificationFcm(
    userId,
    { type = "new_messages", chatId = null, title, previewBody = null, body = "New message" }
) {
    try {
        if (!ensureFirebaseApp()) return;

        const rows = await getUserFcmTokens(userId);
        if (rows.length === 0) return;

        const prefs = await getCachedNotificationPrefs(userId);
        if (!prefs || prefs.push_enabled === false) return;
        if (prefs[type] === false) return;

        if (chatId && type !== "incoming_calls") {
            const muted = await isChatMutedForUser(userId, chatId);
            if (muted) return;
        }

        const unreadRows = await sql`
            SELECT COUNT(*)::int AS cnt
            FROM messages m
            JOIN chats c ON m.chat_id = c.id
            WHERE (c.user1_id = ${userId} OR c.user2_id = ${userId})
              AND m.sender_id != ${userId}
              AND COALESCE(m.is_read, FALSE) = FALSE
              AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
        `;
        const unreadCount = unreadRows[0]?.cnt || 0;

        const showPreview = prefs.message_preview !== false;
        const isSilent = prefs.sound === "none";
        const finalBody =
            (type === "new_messages" || type === "group_messages") && !showPreview
                ? "New message"
                : previewBody || body || "New message";

        const channelId = isSilent ? "chattly_messages_silent" : "chattly_messages";

        await sendRawFcmToTokens(userId, rows, (token) => ({
            token,
            notification: {
                title: title || "Chattly",
                body: finalBody,
            },
            android: {
                priority: "high",
                notification: {
                    channelId,
                    tag: `chattly-${type}-${chatId || "general"}`,
                    visibility: showPreview ? "public" : "private",
                    notificationCount: unreadCount,
                    ...(isSilent ? {} : { sound: "default" }),
                },
            },
            data: {
                type: String(type),
                chatId: chatId ? String(chatId) : "",
                url: chatId ? `/home?chat=${chatId}` : "/home",
            },
        }));
    } catch (err) {
        console.warn("[FCM] sendChatNotificationFcm failed:", err?.message);
    }
}
