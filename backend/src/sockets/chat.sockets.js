import jwt from "jsonwebtoken";
import { getUserChats, createMessage, editMessage, deleteMessage } from "../controllers/message.controllers.js";

import { initCallSocket } from "./call.sockets.js";

let ioInstance = null;
// Map<string, Set<string>> of userId -> active socket IDs
const onlineUsers = new Map();

const getIO = () => ioInstance;

const getOnlineUserIds = () => Array.from(onlineUsers.keys());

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

            // Track online presence across multiple tabs/connections
            let userSockets = onlineUsers.get(userKey);
            const wasOffline = !userSockets || userSockets.size === 0;
            if (!userSockets) {
                userSockets = new Set();
                onlineUsers.set(userKey, userSockets);
            }
            userSockets.add(socket.id);

            // Send current online users to this socket and notify others if newly online
            socket.emit("online_users", getOnlineUserIds());
            if (wasOffline) {
                socket.broadcast.emit("user_online", { userId: userKey });
            }

            socket.on("get_online_users", () => {
                socket.emit("online_users", getOnlineUserIds());
            });

            // Join personal room + all chat rooms
            socket.join(userKey);
            const chats = await getUserChats(userId);
            chats.forEach(chat => socket.join(String(chat.id)));

            // JOIN NEW CHAT    
            socket.on("join_chat", (chatId) => {
                if (chatId) socket.join(String(chatId));
            });

            // SEND MESSAGE
            socket.on("send_message", async ({ chatId, content }) => {
                try {
                    if (!chatId || !content?.trim()) return;
                    const message = await createMessage(userId, chatId, content);
                    if (message) io.to(String(chatId)).emit("receive_message", message);
                } catch (err) {
                    console.error("Error sending message:", err);
                }
            });

            // EDIT MESSAGE
            socket.on("edit_message", async ({ messageId, content }) => {
                try {
                    if (!messageId || !content?.trim()) return;
                    const result = await editMessage(userId, messageId, content);
                    if (result) io.to(String(result.chatId)).emit("message_updated", result.message);
                } catch (err) {
                    console.error("Error editing message:", err);
                }
            });

            // DELETE MESSAGE
            socket.on("delete_message", async ({ messageId }) => {
                try {
                    if (!messageId) return;
                    const result = await deleteMessage(userId, messageId);
                    if (result) io.to(String(result.chatId)).emit("message_deleted", result);
                } catch (err) {
                    console.error("Error deleting message:", err);
                }
            });

            // initialize call events
            initCallSocket(io, socket);

            // DISCONNECT
            socket.on("disconnect", () => {
                const sockets = onlineUsers.get(userKey);
                if (sockets) {
                    sockets.delete(socket.id);
                    if (sockets.size === 0) {
                        onlineUsers.delete(userKey);
                        io.emit("user_offline", { userId: userKey });
                    }
                }
                console.log(`User ${userId} disconnected`);
            });

        } catch (error) {
            console.error("Socket error:", error);
        }
    });
};

export { initChatSocket, getIO };
