import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { sql } from "../db/index.js";
import { getIO } from "../sockets/chat.sockets.js";
import { deleteAttachmentsFromCloudinary } from "../utils/cloudinary.js";
import { cleanupDeletedForBoth } from "./message.controllers.js";
import cache from "../utils/cache.js";

const getUserChats = asyncHandler(async (req, res) => {
    const userId = req.user?.id;

    const chats = await sql`
        SELECT
            c.id,
            c.user1_id,
            c.user2_id,
            c.created_at,
            CASE WHEN c.user1_id = ${userId} THEN COALESCE(NULLIF(u2.display_name, ''), u2.username) ELSE COALESCE(NULLIF(u1.display_name, ''), u1.username) END AS partner_name,
            CASE WHEN c.user1_id = ${userId} THEN u2.username ELSE u1.username END AS partner_username,
            CASE WHEN c.user1_id = ${userId} THEN u2.display_name ELSE u1.display_name END AS partner_display_name,
            CASE WHEN c.user1_id = ${userId} THEN u2.bio ELSE u1.bio END AS partner_bio,
            CASE WHEN c.user1_id = ${userId} THEN u2.avatar ELSE u1.avatar END AS partner_avatar,
            CASE WHEN c.user1_id = ${userId} THEN u2.id ELSE u1.id END AS partner_id,
            CASE
                WHEN c.user1_id = ${userId} THEN (CASE WHEN COALESCE(u2.show_last_seen, TRUE) THEN u2.last_seen ELSE NULL END)
                ELSE (CASE WHEN COALESCE(u1.show_last_seen, TRUE) THEN u1.last_seen ELSE NULL END)
            END AS partner_last_seen,
            lm.last_message,
            lm.last_message_time,
            lm.last_message_sender_id,
            lm.last_message_status,
            COALESCE(uc.unread_count, 0)::int AS unread_count,
            (mc.id IS NOT NULL) AS is_muted,
            mc.muted_until
        FROM chats c
        JOIN users u1 ON c.user1_id = u1.id
        JOIN users u2 ON c.user2_id = u2.id
        LEFT JOIN LATERAL (
            SELECT
                CASE
                    WHEN COALESCE(deleted_for_everyone, FALSE) THEN 'This message was deleted'
                    WHEN NULLIF(content, '') IS NOT NULL THEN content
                    WHEN message_type = 'image' THEN '📷 Photo'
                    WHEN message_type = 'video' THEN '🎥 Video'
                    WHEN message_type = 'voice' THEN '🎤 Voice message'
                    WHEN message_type = 'audio' THEN '🎵 Audio'
                    WHEN message_type = 'media' THEN '📎 Media attachments'
                    ELSE '📎 Attachment'
                END AS last_message,
                created_at AS last_message_time,
                sender_id AS last_message_sender_id,
                COALESCE(status, CASE WHEN is_read THEN 'read' WHEN COALESCE(is_delivered, FALSE) THEN 'delivered' ELSE 'sent' END) AS last_message_status
            FROM messages
            WHERE chat_id = c.id
              AND NOT (${userId} = ANY(COALESCE(deleted_for, '{}')))
            ORDER BY created_at DESC
            LIMIT 1
        ) lm ON TRUE
        LEFT JOIN LATERAL (
            SELECT COUNT(*)::int AS unread_count
            FROM messages
            WHERE chat_id = c.id
              AND sender_id != ${userId}
              AND COALESCE(is_read, FALSE) = FALSE
              AND NOT (${userId} = ANY(COALESCE(deleted_for, '{}')))
        ) uc ON TRUE
        LEFT JOIN LATERAL (
            SELECT id, muted_until
            FROM muted_chats
            WHERE chat_id = c.id
              AND user_id = ${userId}
              AND (muted_until IS NULL OR muted_until > NOW())
            LIMIT 1
        ) mc ON TRUE
        WHERE c.user1_id = ${userId} OR c.user2_id = ${userId}
        ORDER BY lm.last_message_time DESC NULLS LAST
    `;

    return res.status(200).json(new ApiResponse(200, chats, "Chats retrieved successfully"));
});

const deleteChat = asyncHandler(async (req, res) => {
    const { chatId } = req.params || {};
    const userId = req.user?.id;

    if (!chatId) {
        throw new ApiError(400, "Chat ID is required");
    }

    const chat = await sql`
        SELECT id, user1_id, user2_id FROM chats WHERE id = ${chatId}
    `;
    if (chat.length === 0) {
        throw new ApiError(404, "Chat not found");
    }
    const isParticipant = chat[0].user1_id === userId || chat[0].user2_id === userId;

    if (!isParticipant) {
        throw new ApiError(403, "You are not authorized to delete this chat");
    }

    const attachments = await sql`
        SELECT ma.public_id, ma.media_type
        FROM message_attachments ma
        JOIN messages m ON ma.message_id = m.id
        WHERE m.chat_id = ${chatId}
    `;
    await deleteAttachmentsFromCloudinary(attachments);

    await sql`
        DELETE FROM chats WHERE id = ${chatId}
    `;
    cache.del(`chat_meta:${chatId}`);
    return res.status(200).json(new ApiResponse(200, {}, "Chat deleted successfully"));
});

const clearChat = asyncHandler(async (req, res) => {
    const { chatId } = req.params || {};
    const { range = "all" } = req.body || {};
    const userId = req.user?.id;

    if (!chatId) {
        throw new ApiError(400, "Chat ID is required");
    }

    const allowedRanges = new Set(["hour", "day", "week", "all"]);
    if (!allowedRanges.has(range)) {
        throw new ApiError(400, "Invalid clear range. Use hour, day, week, or all");
    }

    const chat = await sql`
        SELECT id, user1_id, user2_id FROM chats WHERE id = ${chatId}
    `;
    if (chat.length === 0) {
        throw new ApiError(404, "Chat not found");
    }
    const isParticipant = chat[0].user1_id === userId || chat[0].user2_id === userId;
    if (!isParticipant) {
        throw new ApiError(403, "You are not authorized to clear this chat");
    }

    let cutoffDate = null;
    const now = Date.now();
    if (range === "hour") cutoffDate = new Date(now - 60 * 60 * 1000);
    else if (range === "day") cutoffDate = new Date(now - 24 * 60 * 60 * 1000);
    else if (range === "week") cutoffDate = new Date(now - 7 * 24 * 60 * 60 * 1000);

    const updated = cutoffDate
        ? await sql`
            UPDATE messages m
            SET deleted_for = array_append(COALESCE(m.deleted_for, '{}'), ${userId})
            WHERE m.chat_id = ${chatId}
              AND m.created_at >= ${cutoffDate}
              AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
            RETURNING m.id
        `
        : await sql`
            UPDATE messages m
            SET deleted_for = array_append(COALESCE(m.deleted_for, '{}'), ${userId})
            WHERE m.chat_id = ${chatId}
              AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
            RETURNING m.id
        `;

    const clearedIds = updated.map((r) => r.id);
    if (clearedIds.length > 0) {
        await cleanupDeletedForBoth(clearedIds);
        getIO()?.to(String(userId)).emit("messages_deleted_for_me", { messageIds: clearedIds });
    }

    return res
        .status(200)
        .json(new ApiResponse(200, { clearedIds, count: clearedIds.length, range }, "Chat cleared successfully"));
});

export { getUserChats, deleteChat, clearChat };
