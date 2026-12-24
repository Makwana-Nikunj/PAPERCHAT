import jwt from "jsonwebtoken";
import {
    getUserChats,
    createMessage,
    forwardMessagesForUser,
    markUserPendingDelivered,
    markChatDelivered,
    markChatRead,
    editMessage,
    deleteMessagesForMe,
    deleteMessagesForEveryone,
    toggleReaction,
    togglePinMessage,
} from "../controllers/message.controllers.js";
import { sql } from "../db/index.js";
import { initCallSocket } from "./call.sockets.js";
import { sendPushToUser } from "../utils/push.js";
import { sendChatNotificationFcm } from "../utils/fcm.js";
import cache from "../utils/cache.js";

let ioInstance = null;
// Map<string, Set<string>> of userId -> active socket IDs
const onlineUsers = new Map();
// Map<string, { showOnline: boolean, showLastSeen: boolean }>
const userPrivacy = new Map();

const getIO = () => ioInstance;

const isSocketConnectedForUser = (userId) => (onlineUsers.get(String(userId))?.size || 0) > 0;

const getOnlineUserIds = () =>
    Array.from(onlineUsers.keys()).filter((uid) => userPrivacy.get(uid)?.showOnline !== false);

const syncUserPrivacy = (userId, { showOnline, showLastSeen, lastSeen }) => {
    const userKey = String(userId);
    const prev = userPrivacy.get(userKey) || { showOnline: true, showLastSeen: true };
    const next = {
        showOnline: typeof showOnline === "boolean" ? showOnline : prev.showOnline,
        showLastSeen: typeof showLastSeen === "boolean" ? showLastSeen : prev.showLastSeen,
    };
    userPrivacy.set(userKey, next);
    cache.set(`user_privacy:${userKey}`, next, 5 * 60 * 1000);

    if (!ioInstance) return;

    const isConnected = isSocketConnectedForUser(userKey);
    const visibleLastSeen = next.showLastSeen ? (lastSeen || new Date().toISOString()) : null;

    if (isConnected) {
        if (next.showOnline) {
            ioInstance.emit("user_online", { userId: userKey });
        } else {
            ioInstance.emit("user_offline", { userId: userKey, lastSeen: visibleLastSeen });
        }
    }

    ioInstance.emit("user_last_seen_updated", {
        userId: userKey,
        lastSeen: visibleLastSeen,
    });
};

const initChatSocket = (io) => {
    ioInstance = io;

    // JWT AUTH MIDDLEWARE — expects accessToken from frontend
    io.use((socket, next) => {
        try {
            const token = socket.handshake.auth?.accessToken;
            if (!token) return next(new Error("Authentication required"));

            const decoded = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
            socket.userId = decoded.id;
            next();
        } catch (err) {
            return next(new Error("Invalid or expired token"));
        }
    });

    io.on("connection", async (socket) => {
        try {
            const userId = socket.userId;
            const userKey = String(userId);

            // Load user's privacy preferences (cached to cut Neon reads on mobile reconnects)
            try {
                const privacyCacheKey = `user_privacy:${userKey}`;
                let cachedPrivacy = cache.get(privacyCacheKey);
                if (!cachedPrivacy) {
                    const rows = await sql`
                        SELECT COALESCE(show_online_status, TRUE) AS show_online_status,
                               COALESCE(show_last_seen, TRUE) AS show_last_seen
                        FROM users WHERE id = ${userId}
                    `;
                    if (rows.length > 0) {
                        cachedPrivacy = {
                            showOnline: rows[0].show_online_status !== false,
                            showLastSeen: rows[0].show_last_seen !== false,
                        };
                        cache.set(privacyCacheKey, cachedPrivacy, 5 * 60 * 1000);
                    }
                }
                if (cachedPrivacy) {
                    userPrivacy.set(userKey, cachedPrivacy);
                }
            } catch (err) {
                console.error("Failed to load user privacy settings:", err);
            }

            // Track online presence across multiple tabs/connections
            let userSockets = onlineUsers.get(userKey);
            const wasOffline = !userSockets || userSockets.size === 0;
            if (!userSockets) {
                userSockets = new Set();
                onlineUsers.set(userKey, userSockets);
            }
            userSockets.add(socket.id);

            const privacy = userPrivacy.get(userKey) || { showOnline: true, showLastSeen: true };

            // Join personal room + all chat rooms
            socket.join(userKey);
            const chats = await getUserChats(userId);
            chats.forEach((chat) => socket.join(String(chat.id)));

            // Mark any pending messages to this user as delivered & notify senders
            try {
                const deliveredGroups = await markUserPendingDelivered(userId);
                deliveredGroups.forEach(({ chatId, messageIds }) => {
                    io.to(String(chatId)).emit("messages_delivered", { chatId, messageIds });
                });
            } catch (err) {
                console.error("Error marking pending messages delivered:", err);
            }

            // Send current visible online users to this socket and notify others if visible & newly online
            socket.emit("online_users", getOnlineUserIds());
            if (wasOffline && privacy.showOnline) {
                socket.broadcast.emit("user_online", { userId: userKey });
            }

            socket.on("get_online_users", () => {
                socket.emit("online_users", getOnlineUserIds());
            });

            // JOIN NEW CHAT
            socket.on("join_chat", (chatId) => {
                if (chatId) socket.join(String(chatId));
            });

            // SEND MESSAGE (supports replyToId & isForwarded)
            socket.on("send_message", async ({ chatId, content, replyToId = null, isForwarded = false }) => {
                try {
                    if (!chatId || !content?.trim()) return;
                    // Quick participant check + online delivery status
                    const result = await createMessage(userId, chatId, content.trim(), {
                        replyToId,
                        isForwarded,
                        isDelivered: false,
                    });
                    if (!result?.message) return;

                    const { message, chat } = result;
                    const partnerId = chat.user1_id === userId ? chat.user2_id : chat.user1_id;

                    if (isSocketConnectedForUser(partnerId)) {
                        await markChatDelivered(partnerId, chatId);
                        message.is_delivered = true;
                        message.status = "delivered";
                    }

                    io.to(String(chatId)).emit("receive_message", message);

                    // Always dispatch Web Push & Android FCM so backgrounded/killed devices receive notifications;
                    sendPushToUser(partnerId, {
                        type: "new_messages",
                        chatId,
                        title: message.sender_name || "New message",
                        previewBody: message.content,
                        body: "New message",
                        url: `/chat/${chatId}`,
                    });
                    sendChatNotificationFcm(partnerId, {
                        type: "new_messages",
                        chatId,
                        title: message.sender_name || "New message",
                        previewBody: message.content,
                        body: "New message",
                    });
                } catch (err) {
                    console.error("Error sending message:", err);
                }
            });

            // FORWARD MESSAGES
            socket.on("forward_messages", async ({ messageIds, targetChatIds }) => {
                try {
                    const created = await forwardMessagesForUser(
                        userId,
                        messageIds,
                        targetChatIds,
                        isSocketConnectedForUser
                    );
                    created.forEach(({ chatId, message }) => {
                        io.to(String(chatId)).emit("receive_message", message);
                    });
                } catch (err) {
                    console.error("Error forwarding messages:", err);
                }
            });

            // MARK DELIVERED
            socket.on("mark_delivered", async ({ chatId }) => {
                try {
                    if (!chatId) return;
                    const result = await markChatDelivered(userId, chatId);
                    if (result) {
                        io.to(String(chatId)).emit("messages_delivered", result);
                    }
                } catch (err) {
                    console.error("Error marking delivered:", err);
                }
            });

            // MARK READ
            socket.on("mark_read", async ({ chatId }) => {
                try {
                    if (!chatId) return;
                    const result = await markChatRead(userId, chatId);
                    if (result) {
                        io.to(String(chatId)).emit("messages_read", result);
                    }
                } catch (err) {
                    console.error("Error marking read:", err);
                }
            });

            // TYPING INDICATOR
            socket.on("typing_start", ({ chatId }) => {
                if (chatId) {
                    socket.to(String(chatId)).emit("user_typing", {
                        chatId: Number(chatId),
                        userId,
                        isTyping: true,
                    });
                }
            });

            socket.on("typing_stop", ({ chatId }) => {
                if (chatId) {
                    socket.to(String(chatId)).emit("user_typing", {
                        chatId: Number(chatId),
                        userId,
                        isTyping: false,
                    });
                }
            });

            // EDIT MESSAGE
            socket.on("edit_message", async ({ messageId, content }) => {
                try {
                    if (!messageId || !content?.trim()) return;
                    const result = await editMessage(userId, messageId, content.trim());
                    if (result) io.to(String(result.chatId)).emit("message_updated", result.message);
                } catch (err) {
                    console.error("Error editing message:", err);
                }
            });

            // DELETE FOR ME (single or multiple)
            socket.on("delete_for_me", async ({ messageIds }) => {
                try {
                    const deletedIds = await deleteMessagesForMe(userId, messageIds);
                    if (deletedIds.length > 0) {
                        io.to(userKey).emit("messages_deleted_for_me", { messageIds: deletedIds });
                    }
                } catch (err) {
                    console.error("Error deleting messages for me:", err);
                }
            });

            // DELETE FOR EVERYONE (single or multiple)
            socket.on("delete_for_everyone", async ({ messageIds }) => {
                try {
                    const groups = await deleteMessagesForEveryone(userId, messageIds);
                    groups.forEach(({ chatId, messageIds: ids }) => {
                        io.to(String(chatId)).emit("messages_deleted_for_everyone", { chatId, messageIds: ids });
                    });
                } catch (err) {
                    console.error("Error deleting messages for everyone:", err);
                }
            });

            // BACKWARD-COMPATIBLE SINGLE DELETE -> delete for everyone
            socket.on("delete_message", async ({ messageId }) => {
                try {
                    if (!messageId) return;
                    const groups = await deleteMessagesForEveryone(userId, [messageId]);
                    groups.forEach(({ chatId, messageIds: ids }) => {
                        io.to(String(chatId)).emit("messages_deleted_for_everyone", { chatId, messageIds: ids });
                    });
                } catch (err) {
                    console.error("Error deleting message:", err);
                }
            });

            // EMOJI REACTION
            socket.on("react_message", async ({ messageId, emoji }) => {
                try {
                    if (!messageId || !emoji) return;
                    const result = await toggleReaction(userId, messageId, emoji);
                    if (result) {
                        io.to(String(result.chatId)).emit("message_reaction_updated", result);
                    }
                } catch (err) {
                    console.error("Error reacting to message:", err);
                }
            });

            // PIN / UNPIN MESSAGE
            socket.on("pin_message", async ({ messageId }) => {
                try {
                    if (!messageId) return;
                    const result = await togglePinMessage(userId, messageId);
                    if (result) {
                        io.to(String(result.chatId)).emit("message_pinned_updated", result);
                    }
                } catch (err) {
                    console.error("Error pinning message:", err);
                }
            });

            // initialize call events
            initCallSocket(io, socket);

            // DISCONNECT
            socket.on("disconnect", async () => {
                const sockets = onlineUsers.get(userKey);
                if (sockets) {
                    sockets.delete(socket.id);
                    if (sockets.size === 0) {
                        onlineUsers.delete(userKey);
                        const nowIso = new Date().toISOString();
                        const throttleKey = `last_seen_write:${userKey}`;
                        if (!cache.get(throttleKey)) {
                            cache.set(throttleKey, true, 15 * 1000);
                            try {
                                await sql`UPDATE users SET last_seen = NOW() WHERE id = ${userId}`;
                            } catch (err) {
                                console.error("Error updating last_seen:", err);
                            }
                        }
                        const currentPrivacy = userPrivacy.get(userKey) || { showOnline: true, showLastSeen: true };
                        io.emit("user_offline", {
                            userId: userKey,
                            lastSeen: currentPrivacy.showLastSeen ? nowIso : null,
                        });
                    }
                }
                console.log(`User ${userId} disconnected`);
            });
        } catch (error) {
            console.error("Socket error:", error);
        }
    });
};

export { initChatSocket, getIO, syncUserPrivacy, isSocketConnectedForUser };
