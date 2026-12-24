import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { sql } from "../db/index.js";
import { parseNotificationPrefs, getVapidPublicKey } from "../utils/push.js";
import cache from "../utils/cache.js";

const ALLOWED_SOUNDS = new Set(["chime", "pop", "bell", "soft", "none"]);

const getVapidKey = asyncHandler(async (req, res) => {
    const publicKey = await getVapidPublicKey();
    return res.status(200).json(new ApiResponse(200, { publicKey }, "VAPID public key fetched"));
});

const getNotificationPreferences = asyncHandler(async (req, res) => {
    const rows = await sql`
        SELECT notification_preferences FROM users WHERE id = ${req.user.id}
    `;
    if (rows.length === 0) throw new ApiError(404, "User not found");

    const prefs = parseNotificationPrefs(rows[0].notification_preferences);
    return res.status(200).json(new ApiResponse(200, prefs, "Notification preferences retrieved"));
});

const updateNotificationPreferences = asyncHandler(async (req, res) => {
    const body = req.body || {};

    const rows = await sql`
        SELECT notification_preferences FROM users WHERE id = ${req.user.id}
    `;
    if (rows.length === 0) throw new ApiError(404, "User not found");

    const current = parseNotificationPrefs(rows[0].notification_preferences);

    const boolKeys = [
        "new_messages",
        "incoming_calls",
        "missed_calls",
        "group_messages",
        "message_preview",
        "push_enabled",
    ];

    const next = { ...current };
    for (const k of boolKeys) {
        if (body[k] !== undefined) {
            if (typeof body[k] !== "boolean") {
                throw new ApiError(400, `${k} must be a boolean`);
            }
            next[k] = body[k];
        }
    }

    if (body.sound !== undefined) {
        if (!ALLOWED_SOUNDS.has(body.sound)) {
            throw new ApiError(400, "Invalid notification sound");
        }
        next.sound = body.sound;
    }

    const [updated] = await sql`
        UPDATE users
        SET notification_preferences = ${sql.json(next)}
        WHERE id = ${req.user.id}
        RETURNING notification_preferences
    `;

    const parsed = parseNotificationPrefs(updated.notification_preferences);
    cache.set(`notif_prefs:${req.user.id}`, parsed, 5 * 60 * 1000);

    return res
        .status(200)
        .json(new ApiResponse(200, parsed, "Notification preferences updated"));
});

const subscribePush = asyncHandler(async (req, res) => {
    const { endpoint, keys } = req.body || {};
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
        throw new ApiError(400, "Valid push subscription endpoint and keys are required");
    }

    await sql`
        INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
        VALUES (${req.user.id}, ${endpoint}, ${keys.p256dh}, ${keys.auth})
        ON CONFLICT (endpoint)
        DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth
    `;

    cache.del(`push_subs:${req.user.id}`);
    return res.status(201).json(new ApiResponse(201, { subscribed: true }, "Push subscription saved"));
});

const unsubscribePush = asyncHandler(async (req, res) => {
    const { endpoint } = req.body || {};
    if (endpoint) {
        await sql`
            DELETE FROM push_subscriptions
            WHERE user_id = ${req.user.id} AND endpoint = ${endpoint}
        `;
    } else {
        await sql`DELETE FROM push_subscriptions WHERE user_id = ${req.user.id}`;
    }

    cache.del(`push_subs:${req.user.id}`);
    return res.status(200).json(new ApiResponse(200, { subscribed: false }, "Push subscription removed"));
});

const muteChat = asyncHandler(async (req, res) => {
    const { chatId } = req.params || {};
    const { durationHours = null } = req.body || {};
    const userId = req.user.id;

    if (!chatId) throw new ApiError(400, "Chat ID is required");

    const chat = await sql`
        SELECT id FROM chats
        WHERE id = ${chatId} AND (user1_id = ${userId} OR user2_id = ${userId})
    `;
    if (chat.length === 0) throw new ApiError(404, "Chat not found");

    const mutedUntil =
        durationHours && Number(durationHours) > 0
            ? new Date(Date.now() + Number(durationHours) * 3600 * 1000).toISOString()
            : null;

    await sql`
        INSERT INTO muted_chats (user_id, chat_id, muted_until)
        VALUES (${userId}, ${chatId}, ${mutedUntil})
        ON CONFLICT (user_id, chat_id)
        DO UPDATE SET muted_until = EXCLUDED.muted_until, created_at = CURRENT_TIMESTAMP
    `;

    return res
        .status(200)
        .json(new ApiResponse(200, { chatId: Number(chatId), is_muted: true, muted_until: mutedUntil }, "Conversation muted"));
});

const unmuteChat = asyncHandler(async (req, res) => {
    const { chatId } = req.params || {};
    const userId = req.user.id;

    if (!chatId) throw new ApiError(400, "Chat ID is required");

    await sql`
        DELETE FROM muted_chats
        WHERE user_id = ${userId} AND chat_id = ${chatId}
    `;

    return res
        .status(200)
        .json(new ApiResponse(200, { chatId: Number(chatId), is_muted: false, muted_until: null }, "Conversation unmuted"));
});

const registerFcmToken = asyncHandler(async (req, res) => {
    const { token, platform = "android" } = req.body || {};
    if (!token || typeof token !== "string") {
        throw new ApiError(400, "Valid FCM token is required");
    }

    await sql`
        INSERT INTO fcm_tokens (user_id, token, platform, updated_at)
        VALUES (${req.user.id}, ${token.trim()}, ${String(platform || "android").slice(0, 20)}, NOW())
        ON CONFLICT (token)
        DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = NOW()
    `;

    cache.del(`fcm_tokens:${req.user.id}`);
    return res.status(200).json(new ApiResponse(200, { registered: true }, "FCM token saved"));
});

const unregisterFcmToken = asyncHandler(async (req, res) => {
    const { token } = req.body || {};
    if (token) {
        await sql`
            DELETE FROM fcm_tokens
            WHERE user_id = ${req.user.id} AND token = ${String(token).trim()}
        `;
    } else {
        await sql`DELETE FROM fcm_tokens WHERE user_id = ${req.user.id}`;
    }

    cache.del(`fcm_tokens:${req.user.id}`);
    return res.status(200).json(new ApiResponse(200, { registered: false }, "FCM token removed"));
});

export {
    getVapidKey,
    getNotificationPreferences,
    updateNotificationPreferences,
    subscribePush,
    unsubscribePush,
    muteChat,
    unmuteChat,
    registerFcmToken,
    unregisterFcmToken,
};
