import fs from "fs";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { sql } from "../db/index.js";
import { uploadOnCloudinary, deleteFromCloudinary, deleteAttachmentsFromCloudinary, mapMediaTypeToResourceType } from "../utils/cloudinary.js";
import { getIO, isSocketConnectedForUser } from "../sockets/chat.sockets.js";
import { sendPushToUser } from "../utils/push.js";
import { sendChatNotificationFcm } from "../utils/fcm.js";
import cache from "../utils/cache.js";

const unlinkSafe = (filePath) => {
    try {
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
        // ignore cleanup error
    }
};

const detectMediaType = (mimeType = "", isVoice = false) => {
    if (isVoice) return "voice";
    const mime = mimeType.toLowerCase();
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("audio/")) return "audio";
    return "file";
};

const formatAttachmentLabel = (attachments = []) => {
    if (!attachments || attachments.length === 0) return "";
    if (attachments.length > 1) return `📎 ${attachments.length} attachments`;
    const type = attachments[0].media_type;
    if (type === "image") return "📷 Photo";
    if (type === "video") return "🎥 Video";
    if (type === "voice") return "🎤 Voice message";
    if (type === "audio") return "🎵 Audio";
    return "📎 Attachment";
};

// Helper to fetch a single enriched message by ID
const getEnrichedMessageById = async (messageId) => {
    const rows = await sql`
        SELECT
            m.id,
            m.content,
            m.sender_id,
            m.chat_id,
            COALESCE(m.message_type, 'text') AS message_type,
            COALESCE(
                m.status,
                CASE WHEN m.is_read THEN 'read' WHEN COALESCE(m.is_delivered, FALSE) THEN 'delivered' ELSE 'sent' END
            ) AS status,
            COALESCE(m.is_delivered, FALSE) AS is_delivered,
            COALESCE(m.is_read, FALSE) AS is_read,
            COALESCE(m.is_edited, FALSE) AS is_edited,
            COALESCE(m.deleted_for_everyone, FALSE) AS deleted_for_everyone,
            m.reply_to_id,
            COALESCE(m.is_forwarded, FALSE) AS is_forwarded,
            COALESCE(m.is_pinned, FALSE) AS is_pinned,
            m.pinned_by,
            m.pinned_at,
            m.created_at,
            m.updated_at,
            u.username AS sender_username,
            COALESCE(NULLIF(u.display_name, ''), u.username) AS sender_name,
            CASE
                WHEN m.reply_to_id IS NOT NULL AND rm.id IS NOT NULL THEN json_build_object(
                    'id', rm.id,
                    'content', CASE
                        WHEN COALESCE(rm.deleted_for_everyone, FALSE) THEN 'This message was deleted'
                        WHEN NULLIF(rm.content, '') IS NOT NULL THEN rm.content
                        ELSE COALESCE(NULLIF(rm.message_type, 'text'), 'Media attachment')
                    END,
                    'sender_id', rm.sender_id,
                    'sender_name', COALESCE(NULLIF(ru.display_name, ''), ru.username),
                    'deleted_for_everyone', COALESCE(rm.deleted_for_everyone, FALSE)
                )
                ELSE NULL
            END AS reply_to,
            COALESCE(
                (
                    SELECT json_agg(
                        json_build_object(
                            'emoji', mr.emoji,
                            'user_id', mr.user_id,
                            'username', rmu.username
                        ) ORDER BY mr.created_at ASC
                    )
                    FROM message_reactions mr
                    JOIN users rmu ON mr.user_id = rmu.id
                    WHERE mr.message_id = m.id
                ),
                '[]'::json
            ) AS reactions,
            COALESCE(
                (
                    SELECT json_agg(
                        json_build_object(
                            'id', ma.id,
                            'url', ma.url,
                            'media_type', ma.media_type,
                            'mime_type', ma.mime_type,
                            'file_name', ma.file_name,
                            'file_size', ma.file_size,
                            'duration_seconds', ma.duration_seconds
                        ) ORDER BY ma.id ASC
                    )
                    FROM message_attachments ma
                    WHERE ma.message_id = m.id
                ),
                '[]'::json
            ) AS attachments
        FROM messages m
        JOIN users u ON m.sender_id = u.id
        LEFT JOIN messages rm ON m.reply_to_id = rm.id
        LEFT JOIN users ru ON rm.sender_id = ru.id
        WHERE m.id = ${messageId}
    `;
    return rows[0] || null;
};

// ============================================
// REST controller — fetch chat history
// ============================================
const getMessagesByChatId = asyncHandler(async (req, res) => {
    const { chatId: rawChatId } = req.params || {};
    const chatId = Number(rawChatId);
    const userId = req.user?.id;
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
    const before = parseInt(req.query.before) || null;
    const afterId = Math.max(parseInt(req.query.afterId) || 0, 0);
    const updatedSinceRaw = req.query.updatedSince ? String(req.query.updatedSince).trim() : null;
    const updatedSince = updatedSinceRaw && !Number.isNaN(Date.parse(updatedSinceRaw)) ? new Date(updatedSinceRaw) : null;

    if (!rawChatId || !Number.isInteger(chatId) || chatId <= 0) {
        throw new ApiError(400, "Valid chat ID is required");
    }

    const chat = await getChatByIdForUser(userId, chatId);
    if (!chat) {
        throw new ApiError(403, "Chat not found or you are not authorized to access it");
    }

    // Read DB clock directly to avoid Render <-> Neon clock skew dropping delta updates
    const [clockRow] = await sql`SELECT NOW() AS server_time`;
    const dbServerTime = clockRow?.server_time ? new Date(clockRow.server_time).toISOString() : new Date().toISOString();

    if (afterId > 0) {
        const NEW_LIMIT = 200;
        const UPDATE_LIMIT = 500;

        // Fetch brand-new messages separately so bulk updated_at changes (e.g. mark_read) never starve new messages
        const newMessages = await sql`
            SELECT
                m.id,
                m.content,
                m.sender_id,
                m.chat_id,
                COALESCE(m.message_type, 'text') AS message_type,
                COALESCE(
                    m.status,
                    CASE WHEN m.is_read THEN 'read' WHEN COALESCE(m.is_delivered, FALSE) THEN 'delivered' ELSE 'sent' END
                ) AS status,
                COALESCE(m.is_delivered, FALSE) AS is_delivered,
                COALESCE(m.is_read, FALSE) AS is_read,
                COALESCE(m.is_edited, FALSE) AS is_edited,
                COALESCE(m.deleted_for_everyone, FALSE) AS deleted_for_everyone,
                m.reply_to_id,
                COALESCE(m.is_forwarded, FALSE) AS is_forwarded,
                COALESCE(m.is_pinned, FALSE) AS is_pinned,
                m.pinned_by,
                m.pinned_at,
                m.created_at,
                m.updated_at,
                u.username AS sender_username,
                COALESCE(NULLIF(u.display_name, ''), u.username) AS sender_name,
                CASE
                    WHEN m.reply_to_id IS NOT NULL AND rm.id IS NOT NULL THEN json_build_object(
                        'id', rm.id,
                        'content', CASE
                            WHEN COALESCE(rm.deleted_for_everyone, FALSE) THEN 'This message was deleted'
                            WHEN NULLIF(rm.content, '') IS NOT NULL THEN rm.content
                            ELSE COALESCE(NULLIF(rm.message_type, 'text'), 'Media attachment')
                        END,
                        'sender_id', rm.sender_id,
                        'sender_name', COALESCE(NULLIF(ru.display_name, ''), ru.username),
                        'deleted_for_everyone', COALESCE(rm.deleted_for_everyone, FALSE)
                    )
                    ELSE NULL
                END AS reply_to,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'emoji', mr.emoji,
                                'user_id', mr.user_id,
                                'username', rmu.username
                            ) ORDER BY mr.created_at ASC
                        )
                        FROM message_reactions mr
                        JOIN users rmu ON mr.user_id = rmu.id
                        WHERE mr.message_id = m.id
                    ),
                    '[]'::json
                ) AS reactions,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'id', ma.id,
                                'url', ma.url,
                                'media_type', ma.media_type,
                                'mime_type', ma.mime_type,
                                'file_name', ma.file_name,
                                'file_size', ma.file_size,
                                'duration_seconds', ma.duration_seconds
                            ) ORDER BY ma.id ASC
                        )
                        FROM message_attachments ma
                        WHERE ma.message_id = m.id
                    ),
                    '[]'::json
                ) AS attachments
            FROM messages m
            JOIN users u ON m.sender_id = u.id
            LEFT JOIN messages rm ON m.reply_to_id = rm.id
            LEFT JOIN users ru ON rm.sender_id = ru.id
            WHERE m.chat_id = ${chatId}
              AND m.id > ${afterId}
              AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
            ORDER BY m.id ASC
            LIMIT ${NEW_LIMIT + 1}
        `;

        const hasMoreNew = newMessages.length > NEW_LIMIT;
        if (hasMoreNew) newMessages.pop();

        let updatedMessages = [];
        let hasMoreUpdates = false;
        if (updatedSince) {
            updatedMessages = await sql`
                SELECT
                    m.id,
                    m.content,
                    m.sender_id,
                    m.chat_id,
                    COALESCE(m.message_type, 'text') AS message_type,
                    COALESCE(
                        m.status,
                        CASE WHEN m.is_read THEN 'read' WHEN COALESCE(m.is_delivered, FALSE) THEN 'delivered' ELSE 'sent' END
                    ) AS status,
                    COALESCE(m.is_delivered, FALSE) AS is_delivered,
                    COALESCE(m.is_read, FALSE) AS is_read,
                    COALESCE(m.is_edited, FALSE) AS is_edited,
                    COALESCE(m.deleted_for_everyone, FALSE) AS deleted_for_everyone,
                    m.reply_to_id,
                    COALESCE(m.is_forwarded, FALSE) AS is_forwarded,
                    COALESCE(m.is_pinned, FALSE) AS is_pinned,
                    m.pinned_by,
                    m.pinned_at,
                    m.created_at,
                    m.updated_at,
                    u.username AS sender_username,
                    COALESCE(NULLIF(u.display_name, ''), u.username) AS sender_name,
                    CASE
                        WHEN m.reply_to_id IS NOT NULL AND rm.id IS NOT NULL THEN json_build_object(
                            'id', rm.id,
                            'content', CASE
                                WHEN COALESCE(rm.deleted_for_everyone, FALSE) THEN 'This message was deleted'
                                WHEN NULLIF(rm.content, '') IS NOT NULL THEN rm.content
                                ELSE COALESCE(NULLIF(rm.message_type, 'text'), 'Media attachment')
                            END,
                            'sender_id', rm.sender_id,
                            'sender_name', COALESCE(NULLIF(ru.display_name, ''), ru.username),
                            'deleted_for_everyone', COALESCE(rm.deleted_for_everyone, FALSE)
                        )
                        ELSE NULL
                    END AS reply_to,
                    COALESCE(
                        (
                            SELECT json_agg(
                                json_build_object(
                                    'emoji', mr.emoji,
                                    'user_id', mr.user_id,
                                    'username', rmu.username
                                ) ORDER BY mr.created_at ASC
                            )
                            FROM message_reactions mr
                            JOIN users rmu ON mr.user_id = rmu.id
                            WHERE mr.message_id = m.id
                        ),
                        '[]'::json
                    ) AS reactions,
                    COALESCE(
                        (
                            SELECT json_agg(
                                json_build_object(
                                    'id', ma.id,
                                    'url', ma.url,
                                    'media_type', ma.media_type,
                                    'mime_type', ma.mime_type,
                                    'file_name', ma.file_name,
                                    'file_size', ma.file_size,
                                    'duration_seconds', ma.duration_seconds
                                ) ORDER BY ma.id ASC
                            )
                            FROM message_attachments ma
                            WHERE ma.message_id = m.id
                        ),
                        '[]'::json
                    ) AS attachments
                FROM messages m
                JOIN users u ON m.sender_id = u.id
                LEFT JOIN messages rm ON m.reply_to_id = rm.id
                LEFT JOIN users ru ON rm.sender_id = ru.id
                WHERE m.chat_id = ${chatId}
                  AND m.id <= ${afterId}
                  AND m.updated_at > ${updatedSince}
                  AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
                ORDER BY m.updated_at ASC, m.id ASC
                LIMIT ${UPDATE_LIMIT + 1}
            `;
            hasMoreUpdates = updatedMessages.length > UPDATE_LIMIT;
            if (hasMoreUpdates) updatedMessages.pop();
        }

        const removedRows = await sql`
            SELECT id FROM messages
            WHERE chat_id = ${chatId}
              AND id <= ${afterId}
              AND ${userId} = ANY(COALESCE(deleted_for, '{}'))
        `;

        const lastUpdatedAt =
            hasMoreUpdates && updatedMessages.length > 0 && updatedMessages[updatedMessages.length - 1].updated_at
                ? new Date(updatedMessages[updatedMessages.length - 1].updated_at).toISOString()
                : dbServerTime;

        const deltaMessages = [...updatedMessages, ...newMessages];
        const nextAfterId =
            newMessages.length > 0
                ? Number(newMessages[newMessages.length - 1].id)
                : afterId;

        return res.status(200).json(new ApiResponse(200, {
            messages: deltaMessages,
            removedIds: removedRows.map((r) => r.id),
            delta: true,
            serverTime: lastUpdatedAt,
            pagination: {
                hasMore: hasMoreNew || hasMoreUpdates,
                hasMoreNew,
                hasMoreUpdates,
                nextAfterId,
                nextCursor: null,
            },
        }, "Delta messages retrieved successfully"));
    }

    let messages;
    if (before) {
        messages = await sql`
            SELECT
                m.id,
                m.content,
                m.sender_id,
                m.chat_id,
                COALESCE(m.message_type, 'text') AS message_type,
                COALESCE(
                    m.status,
                    CASE WHEN m.is_read THEN 'read' WHEN COALESCE(m.is_delivered, FALSE) THEN 'delivered' ELSE 'sent' END
                ) AS status,
                COALESCE(m.is_delivered, FALSE) AS is_delivered,
                COALESCE(m.is_read, FALSE) AS is_read,
                COALESCE(m.is_edited, FALSE) AS is_edited,
                COALESCE(m.deleted_for_everyone, FALSE) AS deleted_for_everyone,
                m.reply_to_id,
                COALESCE(m.is_forwarded, FALSE) AS is_forwarded,
                COALESCE(m.is_pinned, FALSE) AS is_pinned,
                m.pinned_by,
                m.pinned_at,
                m.created_at,
                m.updated_at,
                u.username AS sender_username,
                COALESCE(NULLIF(u.display_name, ''), u.username) AS sender_name,
                CASE
                    WHEN m.reply_to_id IS NOT NULL AND rm.id IS NOT NULL THEN json_build_object(
                        'id', rm.id,
                        'content', CASE
                            WHEN COALESCE(rm.deleted_for_everyone, FALSE) THEN 'This message was deleted'
                            WHEN NULLIF(rm.content, '') IS NOT NULL THEN rm.content
                            ELSE COALESCE(NULLIF(rm.message_type, 'text'), 'Media attachment')
                        END,
                        'sender_id', rm.sender_id,
                        'sender_name', COALESCE(NULLIF(ru.display_name, ''), ru.username),
                        'deleted_for_everyone', COALESCE(rm.deleted_for_everyone, FALSE)
                    )
                    ELSE NULL
                END AS reply_to,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'emoji', mr.emoji,
                                'user_id', mr.user_id,
                                'username', rmu.username
                            ) ORDER BY mr.created_at ASC
                        )
                        FROM message_reactions mr
                        JOIN users rmu ON mr.user_id = rmu.id
                        WHERE mr.message_id = m.id
                    ),
                    '[]'::json
                ) AS reactions,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'id', ma.id,
                                'url', ma.url,
                                'media_type', ma.media_type,
                                'mime_type', ma.mime_type,
                                'file_name', ma.file_name,
                                'file_size', ma.file_size,
                                'duration_seconds', ma.duration_seconds
                            ) ORDER BY ma.id ASC
                        )
                        FROM message_attachments ma
                        WHERE ma.message_id = m.id
                    ),
                    '[]'::json
                ) AS attachments
            FROM messages m
            JOIN users u ON m.sender_id = u.id
            LEFT JOIN messages rm ON m.reply_to_id = rm.id
            LEFT JOIN users ru ON rm.sender_id = ru.id
            WHERE m.chat_id = ${chatId}
              AND m.id < ${before}
              AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
            ORDER BY m.created_at DESC, m.id DESC
            LIMIT ${limit + 1}
        `;
    } else {
        messages = await sql`
            SELECT
                m.id,
                m.content,
                m.sender_id,
                m.chat_id,
                COALESCE(m.message_type, 'text') AS message_type,
                COALESCE(
                    m.status,
                    CASE WHEN m.is_read THEN 'read' WHEN COALESCE(m.is_delivered, FALSE) THEN 'delivered' ELSE 'sent' END
                ) AS status,
                COALESCE(m.is_delivered, FALSE) AS is_delivered,
                COALESCE(m.is_read, FALSE) AS is_read,
                COALESCE(m.is_edited, FALSE) AS is_edited,
                COALESCE(m.deleted_for_everyone, FALSE) AS deleted_for_everyone,
                m.reply_to_id,
                COALESCE(m.is_forwarded, FALSE) AS is_forwarded,
                COALESCE(m.is_pinned, FALSE) AS is_pinned,
                m.pinned_by,
                m.pinned_at,
                m.created_at,
                m.updated_at,
                u.username AS sender_username,
                COALESCE(NULLIF(u.display_name, ''), u.username) AS sender_name,
                CASE
                    WHEN m.reply_to_id IS NOT NULL AND rm.id IS NOT NULL THEN json_build_object(
                        'id', rm.id,
                        'content', CASE
                            WHEN COALESCE(rm.deleted_for_everyone, FALSE) THEN 'This message was deleted'
                            WHEN NULLIF(rm.content, '') IS NOT NULL THEN rm.content
                            ELSE COALESCE(NULLIF(rm.message_type, 'text'), 'Media attachment')
                        END,
                        'sender_id', rm.sender_id,
                        'sender_name', COALESCE(NULLIF(ru.display_name, ''), ru.username),
                        'deleted_for_everyone', COALESCE(rm.deleted_for_everyone, FALSE)
                    )
                    ELSE NULL
                END AS reply_to,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'emoji', mr.emoji,
                                'user_id', mr.user_id,
                                'username', rmu.username
                            ) ORDER BY mr.created_at ASC
                        )
                        FROM message_reactions mr
                        JOIN users rmu ON mr.user_id = rmu.id
                        WHERE mr.message_id = m.id
                    ),
                    '[]'::json
                ) AS reactions,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'id', ma.id,
                                'url', ma.url,
                                'media_type', ma.media_type,
                                'mime_type', ma.mime_type,
                                'file_name', ma.file_name,
                                'file_size', ma.file_size,
                                'duration_seconds', ma.duration_seconds
                            ) ORDER BY ma.id ASC
                        )
                        FROM message_attachments ma
                        WHERE ma.message_id = m.id
                    ),
                    '[]'::json
                ) AS attachments
            FROM messages m
            JOIN users u ON m.sender_id = u.id
            LEFT JOIN messages rm ON m.reply_to_id = rm.id
            LEFT JOIN users ru ON rm.sender_id = ru.id
            WHERE m.chat_id = ${chatId}
              AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
            ORDER BY m.created_at DESC, m.id DESC
            LIMIT ${limit + 1}
        `;
    }

    const hasMore = messages.length > limit;
    if (hasMore) messages.pop();

    messages.reverse();

    const nextCursor = hasMore && messages.length > 0 ? messages[0].id : null;

    return res.status(200).json(new ApiResponse(200, {
        messages,
        serverTime: dbServerTime,
        pagination: { hasMore, nextCursor }
    }, "Messages retrieved successfully"));
});

// ============================================
// REST controller — upload & send media/attachments
// ============================================
const sendMediaMessage = asyncHandler(async (req, res) => {
    const { chatId } = req.params || {};
    const userId = req.user?.id;
    const files = req.files || [];
    const { content = "", replyToId = null, isVoice = "false", durations = "[]" } = req.body || {};

    let aborted = false;
    req.on("aborted", () => {
        aborted = true;
    });

    const cleanupLocalFiles = () => {
        files.forEach((f) => unlinkSafe(f.path));
    };

    if (!chatId) {
        cleanupLocalFiles();
        throw new ApiError(400, "Chat ID is required");
    }

    const chat = await getChatByIdForUser(userId, chatId);
    if (!chat) {
        cleanupLocalFiles();
        throw new ApiError(403, "You are not authorized to send media to this chat");
    }

    if (files.length === 0) {
        throw new ApiError(400, "At least one media file is required");
    }

    let parsedDurations = [];
    try {
        const parsed = JSON.parse(durations);
        if (Array.isArray(parsed)) parsedDurations = parsed;
    } catch {
        parsedDurations = [];
    }

    const voiceMode = String(isVoice) === "true";
    const uploadedAssets = [];

    try {
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            if (aborted) {
                cleanupLocalFiles();
                return res.status(499).end();
            }

            const mediaType = detectMediaType(file.mimetype, voiceMode);
            const cloudRes = await uploadOnCloudinary(file.path, "auto", "chattly_media");
            if (!cloudRes?.secure_url) {
                throw new ApiError(500, `Failed to upload ${file.originalname}`);
            }

            const durationVal =
                parsedDurations[i] !== undefined && parsedDurations[i] !== null
                    ? Number(parsedDurations[i])
                    : typeof cloudRes.duration === "number"
                      ? cloudRes.duration
                      : null;

            uploadedAssets.push({
                url: cloudRes.secure_url,
                public_id: cloudRes.public_id,
                cloudinary_type: cloudRes.resource_type || "auto",
                media_type: mediaType,
                mime_type: file.mimetype || null,
                file_name: file.originalname || "media",
                file_size: file.size || null,
                duration_seconds: Number.isFinite(durationVal) ? durationVal : null,
            });
        }

        if (aborted) {
            for (const asset of uploadedAssets) {
                await deleteFromCloudinary(asset.public_id, asset.cloudinary_type === "raw" ? "raw" : asset.cloudinary_type === "video" ? "video" : "image").catch(() => {});
            }
            return res.status(499).end();
        }

        let validReplyId = null;
        if (replyToId) {
            const replyMsg = await sql`
                SELECT id FROM messages WHERE id = ${replyToId} AND chat_id = ${chatId}
            `;
            if (replyMsg.length > 0) validReplyId = replyMsg[0].id;
        }

        const partnerId = chat.user1_id === userId ? chat.user2_id : chat.user1_id;
        const isDelivered = isSocketConnectedForUser(partnerId);
        const status = isDelivered ? "delivered" : "sent";
        const uniqueTypes = [...new Set(uploadedAssets.map((a) => a.media_type))];
        const messageType = uniqueTypes.length === 1 ? uniqueTypes[0] : "media";

        const [inserted] = await sql`
            INSERT INTO messages (chat_id, sender_id, content, message_type, reply_to_id, is_delivered, status)
            VALUES (${chatId}, ${userId}, ${String(content || "").trim()}, ${messageType}, ${validReplyId}, ${isDelivered}, ${status})
            RETURNING id
        `;

        for (const asset of uploadedAssets) {
            await sql`
                INSERT INTO message_attachments (message_id, url, public_id, media_type, mime_type, file_name, file_size, duration_seconds)
                VALUES (${inserted.id}, ${asset.url}, ${asset.public_id}, ${asset.media_type}, ${asset.mime_type}, ${asset.file_name}, ${asset.file_size}, ${asset.duration_seconds})
            `;
        }

        const enriched = await getEnrichedMessageById(inserted.id);

        const io = getIO();
        if (io && enriched) {
            io.to(String(chatId)).emit("receive_message", enriched);
        }

        if (enriched) {
            const mediaPreview = enriched.content || formatAttachmentLabel(enriched.attachments);
            sendPushToUser(partnerId, {
                type: "new_messages",
                chatId,
                title: enriched.sender_name || "New message",
                previewBody: mediaPreview,
                body: "New message",
                url: `/chat/${chatId}`,
            });
            sendChatNotificationFcm(partnerId, {
                type: "new_messages",
                chatId,
                title: enriched.sender_name || "New message",
                previewBody: mediaPreview,
                body: "New message",
            });
        }

        return res.status(201).json(new ApiResponse(201, enriched, "Media message sent successfully"));
    } catch (error) {
        cleanupLocalFiles();
        throw error;
    }
});

// ============================================
// Socket service functions — called from chat.sockets.js
// ============================================

const getUserChats = async (userId) => {
    return await sql`
        SELECT id, user1_id, user2_id FROM chats
        WHERE user1_id = ${userId} OR user2_id = ${userId};
    `;
};

const getChatByIdForUser = async (userId, chatId) => {
    const cacheKey = `chat_meta:${chatId}`;
    let chat = cache.get(cacheKey);
    if (!chat) {
        const rows = await sql`
            SELECT id, user1_id, user2_id FROM chats WHERE id = ${chatId};
        `;
        if (rows.length === 0) return null;
        chat = rows[0];
        cache.set(cacheKey, chat, 10 * 60 * 1000);
    }
    if (Number(chat.user1_id) !== Number(userId) && Number(chat.user2_id) !== Number(userId)) {
        return null;
    }
    return chat;
};

const createMessage = async (userId, chatId, content, { replyToId = null, isForwarded = false, isDelivered = false } = {}) => {
    const chat = await getChatByIdForUser(userId, chatId);
    if (!chat) return null;

    let validReplyId = null;
    if (replyToId) {
        const replyMsg = await sql`
            SELECT id FROM messages WHERE id = ${replyToId} AND chat_id = ${chatId}
        `;
        if (replyMsg.length > 0) {
            validReplyId = replyMsg[0].id;
        }
    }

    const status = isDelivered ? "delivered" : "sent";
    const [inserted] = await sql`
        INSERT INTO messages (chat_id, sender_id, content, message_type, reply_to_id, is_forwarded, is_delivered, status)
        VALUES (${chatId}, ${userId}, ${content}, 'text', ${validReplyId}, ${Boolean(isForwarded)}, ${Boolean(isDelivered)}, ${status})
        RETURNING id;
    `;

    const message = await getEnrichedMessageById(inserted.id);
    return { message, chat };
};

const forwardMessagesForUser = async (userId, messageIds, targetChatIds, isPartnerOnlineFn) => {
    if (!Array.isArray(messageIds) || !Array.isArray(targetChatIds)) return [];
    const cleanMsgIds = [...new Set(messageIds.map(Number).filter(Boolean))];
    const cleanChatIds = [...new Set(targetChatIds.map(Number).filter(Boolean))];
    if (cleanMsgIds.length === 0 || cleanChatIds.length === 0) return [];

    const sources = await sql`
        SELECT m.id, m.content, COALESCE(m.message_type, 'text') AS message_type
        FROM messages m
        JOIN chats c ON m.chat_id = c.id
        WHERE m.id = ANY(${cleanMsgIds}::int[])
          AND (c.user1_id = ${userId} OR c.user2_id = ${userId})
          AND COALESCE(m.deleted_for_everyone, FALSE) = FALSE
          AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
        ORDER BY m.created_at ASC
    `;

    const created = [];
    for (const targetChatId of cleanChatIds) {
        const targetChat = await getChatByIdForUser(userId, targetChatId);
        if (!targetChat) continue;

        const partnerId = targetChat.user1_id === userId ? targetChat.user2_id : targetChat.user1_id;
        const delivered = typeof isPartnerOnlineFn === "function" ? isPartnerOnlineFn(partnerId) : false;
        const status = delivered ? "delivered" : "sent";

        for (const src of sources) {
            const [inserted] = await sql`
                INSERT INTO messages (chat_id, sender_id, content, message_type, is_forwarded, is_delivered, status)
                VALUES (${targetChatId}, ${userId}, ${src.content || ""}, ${src.message_type}, TRUE, ${delivered}, ${status})
                RETURNING id
            `;

            // Copy attachments if any
            const srcAttachments = await sql`
                SELECT url, public_id, media_type, mime_type, file_name, file_size, duration_seconds
                FROM message_attachments
                WHERE message_id = ${src.id}
                ORDER BY id ASC
            `;
            for (const att of srcAttachments) {
                await sql`
                    INSERT INTO message_attachments (message_id, url, public_id, media_type, mime_type, file_name, file_size, duration_seconds)
                    VALUES (${inserted.id}, ${att.url}, ${att.public_id}, ${att.media_type}, ${att.mime_type}, ${att.file_name}, ${att.file_size}, ${att.duration_seconds})
                `;
            }

            const enriched = await getEnrichedMessageById(inserted.id);
            if (enriched) {
                created.push({ chatId: targetChatId, message: enriched });
            }
        }
    }

    return created;
};

const markUserPendingDelivered = async (userId) => {
    const updated = await sql`
        UPDATE messages m
        SET is_delivered = TRUE,
            status = CASE WHEN m.is_read THEN 'read' ELSE 'delivered' END
        FROM chats c
        WHERE m.chat_id = c.id
          AND (c.user1_id = ${userId} OR c.user2_id = ${userId})
          AND m.sender_id != ${userId}
          AND COALESCE(m.is_delivered, FALSE) = FALSE
        RETURNING m.id, m.chat_id
    `;

    const byChat = new Map();
    updated.forEach((row) => {
        if (!byChat.has(row.chat_id)) byChat.set(row.chat_id, []);
        byChat.get(row.chat_id).push(row.id);
    });
    return Array.from(byChat.entries()).map(([chatId, messageIds]) => ({ chatId, messageIds }));
};

const markChatDelivered = async (userId, chatId) => {
    const chat = await getChatByIdForUser(userId, chatId);
    if (!chat) return null;

    const updated = await sql`
        UPDATE messages
        SET is_delivered = TRUE,
            status = CASE WHEN is_read THEN 'read' ELSE 'delivered' END
        WHERE chat_id = ${chatId}
          AND sender_id != ${userId}
          AND COALESCE(is_delivered, FALSE) = FALSE
        RETURNING id
    `;

    if (updated.length === 0) return null;
    return { chatId: Number(chatId), messageIds: updated.map((r) => r.id) };
};

const markChatRead = async (userId, chatId) => {
    const chat = await getChatByIdForUser(userId, chatId);
    if (!chat) return null;

    const updated = await sql`
        UPDATE messages
        SET is_read = TRUE,
            is_delivered = TRUE,
            status = 'read'
        WHERE chat_id = ${chatId}
          AND sender_id != ${userId}
          AND (COALESCE(is_read, FALSE) = FALSE OR COALESCE(is_delivered, FALSE) = FALSE)
        RETURNING id
    `;

    if (updated.length === 0) return null;
    return { chatId: Number(chatId), messageIds: updated.map((r) => r.id), readBy: userId };
};

const editMessage = async (userId, messageId, content) => {
    const existing = await sql`
        SELECT id, sender_id, chat_id, COALESCE(deleted_for_everyone, FALSE) AS deleted_for_everyone
        FROM messages
        WHERE id = ${messageId} AND sender_id = ${userId};
    `;
    if (existing.length === 0 || existing[0].deleted_for_everyone) return null;

    await sql`
        UPDATE messages
        SET content = ${content}, is_edited = TRUE
        WHERE id = ${messageId};
    `;

    const updated = await getEnrichedMessageById(messageId);
    return { message: updated, chatId: existing[0].chat_id };
};

const cleanupDeletedForBoth = async (messageIds = []) => {
    const cleanIds = [...new Set((Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number).filter(Boolean))];
    if (cleanIds.length === 0) return;

    const orphanedAttachments = await sql`
        SELECT ma.id, ma.public_id, ma.media_type
        FROM message_attachments ma
        JOIN messages m ON ma.message_id = m.id
        JOIN chats c ON m.chat_id = c.id
        WHERE m.id = ANY(${cleanIds}::int[])
          AND c.user1_id = ANY(COALESCE(m.deleted_for, '{}'))
          AND c.user2_id = ANY(COALESCE(m.deleted_for, '{}'))
    `;

    if (orphanedAttachments.length === 0) return;

    await deleteAttachmentsFromCloudinary(orphanedAttachments);
    const attIds = orphanedAttachments.map((a) => a.id);
    await sql`DELETE FROM message_attachments WHERE id = ANY(${attIds}::int[])`;
};

const deleteMessagesForMe = async (userId, messageIds) => {
    const cleanIds = [...new Set((Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number).filter(Boolean))];
    if (cleanIds.length === 0) return [];

    const updated = await sql`
        UPDATE messages m
        SET deleted_for = array_append(COALESCE(m.deleted_for, '{}'), ${userId})
        FROM chats c
        WHERE m.id = ANY(${cleanIds}::int[])
          AND m.chat_id = c.id
          AND (c.user1_id = ${userId} OR c.user2_id = ${userId})
          AND NOT (${userId} = ANY(COALESCE(m.deleted_for, '{}')))
        RETURNING m.id
    `;

    const deletedIds = updated.map((r) => r.id);
    await cleanupDeletedForBoth(deletedIds);
    return deletedIds;
};

const deleteMessagesForEveryone = async (userId, messageIds) => {
    const cleanIds = [...new Set((Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number).filter(Boolean))];
    if (cleanIds.length === 0) return [];

    const updated = await sql`
        UPDATE messages
        SET deleted_for_everyone = TRUE,
            content = 'This message was deleted',
            message_type = 'text',
            is_pinned = FALSE,
            pinned_by = NULL,
            pinned_at = NULL
        WHERE id = ANY(${cleanIds}::int[])
          AND sender_id = ${userId}
        RETURNING id, chat_id
    `;

    if (updated.length === 0) return [];

    const affectedIds = updated.map((r) => r.id);
    const attachmentsToRemove = await sql`
        SELECT public_id, media_type FROM message_attachments WHERE message_id = ANY(${affectedIds}::int[])
    `;
    await deleteAttachmentsFromCloudinary(attachmentsToRemove);
    await sql`DELETE FROM message_reactions WHERE message_id = ANY(${affectedIds}::int[])`;
    await sql`DELETE FROM message_attachments WHERE message_id = ANY(${affectedIds}::int[])`;

    const byChat = new Map();
    updated.forEach((r) => {
        if (!byChat.has(r.chat_id)) byChat.set(r.chat_id, []);
        byChat.get(r.chat_id).push(r.id);
    });

    return Array.from(byChat.entries()).map(([chatId, ids]) => ({ chatId, messageIds: ids }));
};

const getMyMedia = asyncHandler(async (req, res) => {
    const userId = req.user?.id;
    const rows = await sql`
        SELECT
            ma.id,
            ma.message_id,
            m.chat_id,
            ma.url,
            ma.public_id,
            ma.media_type,
            ma.mime_type,
            ma.file_name,
            COALESCE(ma.file_size, 0)::bigint AS file_size,
            ma.duration_seconds,
            ma.created_at,
            CASE
                WHEN c.user1_id = ${userId} THEN COALESCE(NULLIF(u2.display_name, ''), u2.username)
                ELSE COALESCE(NULLIF(u1.display_name, ''), u1.username)
            END AS partner_name
        FROM message_attachments ma
        JOIN messages m ON ma.message_id = m.id
        JOIN chats c ON m.chat_id = c.id
        JOIN users u1 ON c.user1_id = u1.id
        JOIN users u2 ON c.user2_id = u2.id
        WHERE m.sender_id = ${userId}
          AND COALESCE(m.deleted_for_everyone, FALSE) = FALSE
        ORDER BY ma.created_at DESC
    `;

    const totalBytes = rows.reduce((sum, r) => sum + Number(r.file_size || 0), 0);
    return res.status(200).json(new ApiResponse(200, { items: rows, totalBytes }, "Uploaded media fetched"));
});

const deleteMyMediaAttachment = asyncHandler(async (req, res) => {
    const { attachmentId } = req.params || {};
    const userId = req.user?.id;

    if (!attachmentId) throw new ApiError(400, "Attachment ID is required");

    const rows = await sql`
        SELECT ma.id, ma.public_id, ma.media_type, ma.message_id, m.chat_id, m.sender_id, m.content
        FROM message_attachments ma
        JOIN messages m ON ma.message_id = m.id
        WHERE ma.id = ${attachmentId}
    `;

    if (rows.length === 0) throw new ApiError(404, "Media attachment not found");
    const target = rows[0];

    if (Number(target.sender_id) !== Number(userId)) {
        throw new ApiError(403, "You can only delete your own uploaded files");
    }

    if (target.public_id) {
        await deleteFromCloudinary(target.public_id, mapMediaTypeToResourceType(target.media_type));
    }

    await sql`DELETE FROM message_attachments WHERE id = ${target.id}`;

    const remaining = await sql`
        SELECT id FROM message_attachments WHERE message_id = ${target.message_id}
    `;

    const io = getIO();
    if (remaining.length === 0 && !String(target.content || "").trim()) {
        await sql`
            UPDATE messages
            SET deleted_for_everyone = TRUE,
                content = 'This message was deleted',
                message_type = 'text',
                is_pinned = FALSE,
                pinned_by = NULL,
                pinned_at = NULL
            WHERE id = ${target.message_id}
        `;
        await sql`DELETE FROM message_reactions WHERE message_id = ${target.message_id}`;
        io?.to(String(target.chat_id)).emit("messages_deleted_for_everyone", {
            chatId: target.chat_id,
            messageIds: [target.message_id],
        });
    } else {
        const updatedMsg = await getEnrichedMessageById(target.message_id);
        if (updatedMsg) {
            io?.to(String(target.chat_id)).emit("message_updated", updatedMsg);
        }
    }

    return res.status(200).json(new ApiResponse(200, { deletedId: Number(attachmentId) }, "Media deleted from cloud storage"));
});

const deleteMessage = async (userId, messageId) => {
    const res = await deleteMessagesForEveryone(userId, [messageId]);
    if (res.length === 0) return null;
    return { messageId: res[0].messageIds[0], chatId: res[0].chatId };
};

const toggleReaction = async (userId, messageId, emoji) => {
    if (!emoji || typeof emoji !== "string" || emoji.length > 32) return null;

    const msgRows = await sql`
        SELECT m.id, m.chat_id, COALESCE(m.deleted_for_everyone, FALSE) AS deleted_for_everyone
        FROM messages m
        JOIN chats c ON m.chat_id = c.id
        WHERE m.id = ${messageId}
          AND (c.user1_id = ${userId} OR c.user2_id = ${userId})
    `;
    if (msgRows.length === 0 || msgRows[0].deleted_for_everyone) return null;

    const existing = await sql`
        SELECT id, emoji FROM message_reactions
        WHERE message_id = ${messageId} AND user_id = ${userId}
    `;

    if (existing.length > 0 && existing[0].emoji === emoji) {
        await sql`DELETE FROM message_reactions WHERE id = ${existing[0].id}`;
    } else {
        await sql`
            INSERT INTO message_reactions (message_id, user_id, emoji)
            VALUES (${messageId}, ${userId}, ${emoji})
            ON CONFLICT (message_id, user_id)
            DO UPDATE SET emoji = EXCLUDED.emoji, created_at = CURRENT_TIMESTAMP
        `;
    }

    await sql`UPDATE messages SET updated_at = NOW() WHERE id = ${messageId}`;

    const reactions = await sql`
        SELECT mr.emoji, mr.user_id, u.username
        FROM message_reactions mr
        JOIN users u ON mr.user_id = u.id
        WHERE mr.message_id = ${messageId}
        ORDER BY mr.created_at ASC
    `;

    return {
        chatId: msgRows[0].chat_id,
        messageId: Number(messageId),
        reactions,
    };
};

const togglePinMessage = async (userId, messageId) => {
    const msgRows = await sql`
        SELECT m.id, m.chat_id, COALESCE(m.is_pinned, FALSE) AS is_pinned,
               COALESCE(m.deleted_for_everyone, FALSE) AS deleted_for_everyone
        FROM messages m
        JOIN chats c ON m.chat_id = c.id
        WHERE m.id = ${messageId}
          AND (c.user1_id = ${userId} OR c.user2_id = ${userId})
    `;
    if (msgRows.length === 0 || msgRows[0].deleted_for_everyone) return null;

    const nextPinned = !msgRows[0].is_pinned;
    const [updated] = await sql`
        UPDATE messages
        SET is_pinned = ${nextPinned},
            pinned_by = ${nextPinned ? userId : null},
            pinned_at = ${nextPinned ? new Date().toISOString() : null}
        WHERE id = ${messageId}
        RETURNING id, chat_id, is_pinned, pinned_by, pinned_at
    `;

    return {
        chatId: updated.chat_id,
        messageId: updated.id,
        is_pinned: updated.is_pinned,
        pinned_by: updated.pinned_by,
        pinned_at: updated.pinned_at,
    };
};

export {
    getMessagesByChatId,
    sendMediaMessage,
    getUserChats,
    getChatByIdForUser,
    createMessage,
    forwardMessagesForUser,
    markUserPendingDelivered,
    markChatDelivered,
    markChatRead,
    editMessage,
    cleanupDeletedForBoth,
    deleteMessagesForMe,
    deleteMessagesForEveryone,
    deleteMessage,
    getMyMedia,
    deleteMyMediaAttachment,
    toggleReaction,
    togglePinMessage,
    formatAttachmentLabel,
};
