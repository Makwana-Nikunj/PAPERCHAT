import { getApps, initializeApp, cert, applicationDefault } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { sql } from "../db/index.js";
import { parseNotificationPrefs } from "./push.js";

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
    const rows = await sql`
        SELECT id, token FROM fcm_tokens WHERE user_id = ${userId}
    `;
    return rows;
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

    const messaging = getMessaging();
    await Promise.all(
        rows.map(async (row) => {
            try {
                // Data-only high-priority payload (NO notification block) so ionic-callkit wakes killed Android apps
                await messaging.send({
                    token: row.token,
                    android: {
                        priority: "high",
                        ttl: 30000,
                    },
                    data: stringifiedData,
                });
            } catch (err) {
                const code = err?.code || "";
                if (
                    code === "messaging/registration-token-not-registered" ||
                    code === "messaging/invalid-registration-token"
                ) {
                    await sql`DELETE FROM fcm_tokens WHERE id = ${row.id}`.catch(() => {});
                } else {
                    console.warn("[FCM] Send error:", code || err?.message);
                }
            }
        })
    );
}

export async function sendIncomingCallFcm(
    userId,
    { callId, chatId, callerId, callerName, hasVideo = false }
) {
    try {
        const userRows = await sql`
            SELECT notification_preferences FROM users WHERE id = ${userId}
        `;
        if (userRows.length === 0) return;
        const prefs = parseNotificationPrefs(userRows[0].notification_preferences);
        if (prefs.incoming_calls === false) return;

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
    if (!callId) return;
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
