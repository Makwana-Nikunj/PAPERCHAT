import * as webpush from "web-push";
import { sql } from "../db/index.js";
import cache from "./cache.js";

const DEFAULT_NOTIFICATION_PREFS = {
    new_messages: true,
    incoming_calls: true,
    missed_calls: true,
    group_messages: true,
    message_preview: true,
    sound: "chime",
    push_enabled: true,
};

let vapidInitialized = false;
let cachedPublicKey = null;

async function ensureVapidKeys() {
    if (vapidInitialized && cachedPublicKey) return cachedPublicKey;

    let publicKey = process.env.VAPID_PUBLIC_KEY;
    let privateKey = process.env.VAPID_PRIVATE_KEY;

    if (!publicKey || !privateKey) {
        const rows = await sql`
            SELECT key, value FROM app_config
            WHERE key IN ('vapid_public_key', 'vapid_private_key')
        `;
        const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
        publicKey = map.vapid_public_key;
        privateKey = map.vapid_private_key;

        if (!publicKey || !privateKey) {
            const generated = webpush.generateVAPIDKeys();
            publicKey = generated.publicKey;
            privateKey = generated.privateKey;
            await sql`
                INSERT INTO app_config (key, value) VALUES ('vapid_public_key', ${publicKey})
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
            `;
            await sql`
                INSERT INTO app_config (key, value) VALUES ('vapid_private_key', ${privateKey})
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
            `;
        }
    }

    webpush.setVapidDetails(
        process.env.VAPID_SUBJECT || "mailto:notifications@chattly.app",
        publicKey,
        privateKey
    );

    cachedPublicKey = publicKey;
    vapidInitialized = true;
    return publicKey;
}

async function getVapidPublicKey() {
    return await ensureVapidKeys();
}

async function isChatMutedForUser(userId, chatId) {
    if (!userId || !chatId) return false;
    const rows = await sql`
        SELECT id FROM muted_chats
        WHERE user_id = ${userId}
          AND chat_id = ${chatId}
          AND (muted_until IS NULL OR muted_until > NOW())
        LIMIT 1
    `;
    return rows.length > 0;
}

function parseNotificationPrefs(raw) {
    let obj = raw;
    if (typeof raw === "string") {
        try {
            obj = JSON.parse(raw);
        } catch {
            obj = {};
        }
    }
    return {
        ...DEFAULT_NOTIFICATION_PREFS,
        ...(obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {}),
    };
}

async function getCachedNotificationPrefs(userId) {
    const key = `notif_prefs:${userId}`;
    const cached = cache.get(key);
    if (cached) return cached;

    const userRows = await sql`
        SELECT notification_preferences FROM users WHERE id = ${userId}
    `;
    if (userRows.length === 0) return null;

    const prefs = parseNotificationPrefs(userRows[0].notification_preferences);
    cache.set(key, prefs, 5 * 60 * 1000);
    return prefs;
}

async function getCachedPushSubscriptions(userId) {
    const key = `push_subs:${userId}`;
    const cached = cache.get(key);
    if (cached) return cached;

    const subs = await sql`
        SELECT id, endpoint, p256dh, auth FROM push_subscriptions
        WHERE user_id = ${userId}
    `;
    cache.set(key, subs, 5 * 60 * 1000);
    return subs;
}

async function sendPushToUser(userId, { type = "new_messages", chatId = null, title, body, previewBody = null, tag, url = "/home", icon = "/chattly_logo.jpg" }) {
    try {
        const subs = await getCachedPushSubscriptions(userId);
        if (subs.length === 0) return;

        const prefs = await getCachedNotificationPrefs(userId);
        if (!prefs) return;

        if (prefs.push_enabled === false) return;
        if (prefs[type] === false) return;

        if (chatId && type !== "incoming_calls") {
            const muted = await isChatMutedForUser(userId, chatId);
            if (muted) return;
        }

        await ensureVapidKeys();

        // Compute unread count for badge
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

        const finalBody =
            (type === "new_messages" || type === "group_messages") && prefs.message_preview === false
                ? "New message"
                : previewBody || body;

        const payload = JSON.stringify({
            title: title || "Chattly",
            body: finalBody || "You have a new notification",
            icon,
            tag: tag || `chattly-${type}-${chatId || "general"}`,
            url,
            unreadCount,
        });

        await Promise.all(
            subs.map(async (sub) => {
                try {
                    await webpush.sendNotification(
                        {
                            endpoint: sub.endpoint,
                            keys: { p256dh: sub.p256dh, auth: sub.auth },
                        },
                        payload
                    );
                } catch (err) {
                    // Remove stale/expired subscriptions
                    if (err.statusCode === 404 || err.statusCode === 410) {
                        cache.del(`push_subs:${userId}`);
                        await sql`DELETE FROM push_subscriptions WHERE id = ${sub.id}`.catch(() => {});
                    }
                }
            })
        );
    } catch (err) {
        console.error("[PUSH] Failed sending web push:", err.message);
    }
}

export {
    DEFAULT_NOTIFICATION_PREFS,
    parseNotificationPrefs,
    getCachedNotificationPrefs,
    ensureVapidKeys,
    getVapidPublicKey,
    isChatMutedForUser,
    sendPushToUser,
};
