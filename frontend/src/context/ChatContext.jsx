import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from "react";
import { api, getAccessToken } from "../services/api";
import { connectSocket, disconnectSocket, getSocket } from "../services/socket";
import { useAuth } from "./AuthContext";
import { useNotifications } from "./NotificationContext";

const ChatContext = createContext(null);

export function ChatProvider({ children }) {
    const { isAuthenticated, user } = useAuth();
    const { notifyNewMessage } = useNotifications();
    const [chats, setChats] = useState([]);
    const [activeChat, setActiveChat] = useState(null);
    const [messages, setMessages] = useState([]);
    const [requests, setRequests] = useState([]);
    const [loadingMessages, setLoadingMessages] = useState(false);
    const [onlineUsers, setOnlineUsers] = useState(() => new Set());
    const [lastSeenMap, setLastSeenMap] = useState({});
    const [typingUsers, setTypingUsers] = useState({});
    const [socketConnected, setSocketConnected] = useState(false);
    const [connectionStatus, setConnectionStatus] = useState("disconnected");

    const socketRef = useRef(null);
    const activeChatRef = useRef(null);
    const chatsRef = useRef([]);
    const userRef = useRef(null);
    const notifyNewMessageRef = useRef(notifyNewMessage);
    const hasConnectedOnceRef = useRef(false);

    useEffect(() => {
        activeChatRef.current = activeChat;
    }, [activeChat]);

    useEffect(() => {
        chatsRef.current = chats;
    }, [chats]);

    useEffect(() => {
        userRef.current = user;
    }, [user]);

    useEffect(() => {
        notifyNewMessageRef.current = notifyNewMessage;
    }, [notifyNewMessage]);

    const loadChats = useCallback(async () => {
        try {
            const res = await api.get("/chats");
            const list = res.data || [];
            setChats(list);
            const seeded = {};
            list.forEach((c) => {
                if (c.partner_id) seeded[String(c.partner_id)] = c.partner_last_seen ?? null;
            });
            setLastSeenMap(seeded);
        } catch (err) {
            console.error("Failed to load chats:", err);
        }
    }, []);

    const loadRequests = useCallback(async () => {
        try {
            const res = await api.get("/requests");
            setRequests(res.data || []);
        } catch (err) {
            console.error("Failed to load requests:", err);
        }
    }, []);

    const loadMessages = useCallback(async (chatId) => {
        setLoadingMessages(true);
        try {
            const res = await api.get(`/messages/${chatId}`);
            const data = res.data;
            setMessages(data?.messages ?? data ?? []);
        } catch (err) {
            console.error("Failed to load messages:", err);
            setMessages([]);
        } finally {
            setLoadingMessages(false);
        }
    }, []);

    // Connect socket when authenticated + handle auto-reconnection
    useEffect(() => {
        if (!isAuthenticated) {
            disconnectSocket();
            socketRef.current = null;
            hasConnectedOnceRef.current = false;
            setSocketConnected(false);
            setConnectionStatus("disconnected");
            return;
        }

        const token = getAccessToken();
        if (!token) return;

        const sock = connectSocket(token);
        socketRef.current = sock;
        setConnectionStatus(sock.connected ? "connected" : "reconnecting");

        const handleConnect = () => {
            setSocketConnected(true);
            setConnectionStatus("connected");
            sock.emit("get_online_users");

            // On reconnect after network drop, re-join active chat & resync state
            if (hasConnectedOnceRef.current) {
                loadChats();
                const current = activeChatRef.current;
                if (current?.id) {
                    sock.emit("join_chat", current.id);
                    loadMessages(current.id);
                    sock.emit("mark_read", { chatId: current.id });
                }
            }
            hasConnectedOnceRef.current = true;
        };

        const handleDisconnect = () => {
            setSocketConnected(false);
            setConnectionStatus("reconnecting");
            setTypingUsers({});
        };

        const handleReconnectAttempt = () => {
            setConnectionStatus("reconnecting");
        };

        const handleOnlineUsers = (userIds) => {
            setOnlineUsers(new Set((userIds || []).map(String)));
        };

        const handleUserOnline = ({ userId }) => {
            if (!userId) return;
            setOnlineUsers((prev) => {
                const next = new Set(prev);
                next.add(String(userId));
                return next;
            });
        };

        const handleUserOffline = ({ userId, lastSeen }) => {
            if (!userId) return;
            const key = String(userId);
            setOnlineUsers((prev) => {
                if (!prev.has(key)) return prev;
                const next = new Set(prev);
                next.delete(key);
                return next;
            });
            setLastSeenMap((prev) => ({ ...prev, [key]: lastSeen ?? null }));
        };

        const handleLastSeenUpdated = ({ userId, lastSeen }) => {
            if (!userId) return;
            setLastSeenMap((prev) => ({ ...prev, [String(userId)]: lastSeen ?? null }));
        };

        const handleReceiveMessage = (message) => {
            const currentChat = activeChatRef.current;
            const currentUser = userRef.current;
            const isActive = currentChat && Number(currentChat.id) === Number(message.chat_id);
            const isOwn = currentUser && Number(message.sender_id) === Number(currentUser.id);

            if (isActive) {
                setMessages((prev) => {
                    if (prev.some((m) => m.id === message.id)) return prev;
                    return [...prev, message];
                });

                if (!isOwn) {
                    sock.emit("mark_read", { chatId: message.chat_id });
                }
            } else if (!isOwn) {
                sock.emit("mark_delivered", { chatId: message.chat_id });
            }

            if (!isOwn) {
                const targetChat = chatsRef.current.find((c) => Number(c.id) === Number(message.chat_id));
                notifyNewMessageRef.current?.(message, targetChat, {
                    silentVisual: Boolean(isActive && !document.hidden),
                });
            }

            // Update chat list preview
            const getPreviewText = () => {
                if (message.deleted_for_everyone) return "This message was deleted";
                if (message.content) return message.content;
                const atts = message.attachments || [];
                if (atts.length > 1) return `📎 ${atts.length} attachments`;
                const t = atts[0]?.media_type || message.message_type;
                if (t === "image") return "📷 Photo";
                if (t === "video") return "🎥 Video";
                if (t === "voice") return "🎤 Voice message";
                if (t === "audio") return "🎵 Audio";
                return "📎 Attachment";
            };
            const previewText = getPreviewText();

            setChats((prev) => {
                const updated = prev.map((chat) => {
                    if (Number(chat.id) !== Number(message.chat_id)) return chat;
                    return {
                        ...chat,
                        last_message: previewText,
                        last_message_time: message.created_at,
                        last_message_sender_id: message.sender_id,
                        last_message_status: message.status || "sent",
                        unread_count: !isActive && !isOwn ? (chat.unread_count || 0) + 1 : 0,
                    };
                });
                return [...updated].sort((a, b) => {
                    const ta = a.last_message_time ? new Date(a.last_message_time).getTime() : 0;
                    const tb = b.last_message_time ? new Date(b.last_message_time).getTime() : 0;
                    return tb - ta;
                });
            });

            // Clear typing indicator when partner sends a message
            if (!isOwn) {
                setTypingUsers((prev) => {
                    if (!prev[message.chat_id]) return prev;
                    const next = { ...prev };
                    delete next[message.chat_id];
                    return next;
                });
            }
        };

        const handleMessagesDelivered = ({ chatId, messageIds }) => {
            if (!Array.isArray(messageIds) || messageIds.length === 0) return;
            const idSet = new Set(messageIds.map(Number));
            setMessages((prev) =>
                prev.map((m) =>
                    idSet.has(Number(m.id)) && !m.is_read
                        ? { ...m, is_delivered: true, status: "delivered" }
                        : m
                )
            );
            setChats((prev) =>
                prev.map((c) =>
                    Number(c.id) === Number(chatId) && c.last_message_status === "sent"
                        ? { ...c, last_message_status: "delivered" }
                        : c
                )
            );
        };

        const handleMessagesRead = ({ chatId, messageIds }) => {
            if (!Array.isArray(messageIds) || messageIds.length === 0) return;
            const idSet = new Set(messageIds.map(Number));
            setMessages((prev) =>
                prev.map((m) =>
                    idSet.has(Number(m.id))
                        ? { ...m, is_delivered: true, is_read: true, status: "read" }
                        : m
                )
            );
            setChats((prev) =>
                prev.map((c) =>
                    Number(c.id) === Number(chatId)
                        ? { ...c, last_message_status: "read", unread_count: 0 }
                        : c
                )
            );
        };

        const handleUserTyping = ({ chatId, userId, isTyping }) => {
            if (userRef.current && Number(userId) === Number(userRef.current.id)) return;
            setTypingUsers((prev) => {
                if (Boolean(prev[chatId]) === Boolean(isTyping)) return prev;
                const next = { ...prev };
                if (isTyping) next[chatId] = true;
                else delete next[chatId];
                return next;
            });
        };

        const handleMessageUpdated = (updatedMsg) => {
            setMessages((prev) =>
                prev.map((m) => (Number(m.id) === Number(updatedMsg.id) ? updatedMsg : m))
            );
        };

        const handleMessagesDeletedForMe = ({ messageIds }) => {
            if (!Array.isArray(messageIds)) return;
            const idSet = new Set(messageIds.map(Number));
            setMessages((prev) => prev.filter((m) => !idSet.has(Number(m.id))));
            loadChats();
        };

        const handleMessagesDeletedForEveryone = ({ chatId, messageIds }) => {
            if (!Array.isArray(messageIds)) return;
            const idSet = new Set(messageIds.map(Number));
            setMessages((prev) =>
                prev.map((m) =>
                    idSet.has(Number(m.id))
                        ? {
                              ...m,
                              deleted_for_everyone: true,
                              content: "This message was deleted",
                              message_type: "text",
                              attachments: [],
                              is_pinned: false,
                              reactions: [],
                          }
                        : m
                )
            );
            setChats((prev) =>
                prev.map((c) =>
                    Number(c.id) === Number(chatId)
                        ? { ...c, last_message: "This message was deleted" }
                        : c
                )
            );
        };

        const handleReactionUpdated = ({ messageId, reactions }) => {
            setMessages((prev) =>
                prev.map((m) => (Number(m.id) === Number(messageId) ? { ...m, reactions: reactions || [] } : m))
            );
        };

        const handlePinnedUpdated = ({ messageId, is_pinned, pinned_by, pinned_at }) => {
            setMessages((prev) =>
                prev.map((m) =>
                    Number(m.id) === Number(messageId) ? { ...m, is_pinned, pinned_by, pinned_at } : m
                )
            );
        };

        const handleNewChat = (chat) => {
            if (chat?.partner_id) {
                setLastSeenMap((prev) => ({
                    ...prev,
                    [String(chat.partner_id)]: chat.partner_last_seen ?? null,
                }));
            }
            setChats((prev) => {
                if (prev.some((c) => c.id === chat.id)) return prev;
                return [chat, ...prev];
            });
        };

        const handleNewRequest = (request) => {
            setRequests((prev) => {
                if (prev.some((r) => r.id === request.id)) return prev;
                return [request, ...prev];
            });
        };

        const handleWindowOnline = () => {
            if (!sock.connected) {
                setConnectionStatus("reconnecting");
                sock.connect();
            }
        };

        const handleWindowOffline = () => {
            setSocketConnected(false);
            setConnectionStatus("disconnected");
        };

        sock.on("connect", handleConnect);
        sock.on("disconnect", handleDisconnect);
        sock.io.on("reconnect_attempt", handleReconnectAttempt);
        sock.on("online_users", handleOnlineUsers);
        sock.on("user_online", handleUserOnline);
        sock.on("user_offline", handleUserOffline);
        sock.on("user_last_seen_updated", handleLastSeenUpdated);
        sock.on("receive_message", handleReceiveMessage);
        sock.on("messages_delivered", handleMessagesDelivered);
        sock.on("messages_read", handleMessagesRead);
        sock.on("user_typing", handleUserTyping);
        sock.on("message_updated", handleMessageUpdated);
        sock.on("messages_deleted_for_me", handleMessagesDeletedForMe);
        sock.on("messages_deleted_for_everyone", handleMessagesDeletedForEveryone);
        sock.on("message_reaction_updated", handleReactionUpdated);
        sock.on("message_pinned_updated", handlePinnedUpdated);
        sock.on("new_chat", handleNewChat);
        sock.on("new_request", handleNewRequest);
        window.addEventListener("online", handleWindowOnline);
        window.addEventListener("offline", handleWindowOffline);

        if (sock.connected) {
            handleConnect();
        }

        return () => {
            sock.off("connect", handleConnect);
            sock.off("disconnect", handleDisconnect);
            sock.io.off("reconnect_attempt", handleReconnectAttempt);
            sock.off("online_users", handleOnlineUsers);
            sock.off("user_online", handleUserOnline);
            sock.off("user_offline", handleUserOffline);
            sock.off("user_last_seen_updated", handleLastSeenUpdated);
            sock.off("receive_message", handleReceiveMessage);
            sock.off("messages_delivered", handleMessagesDelivered);
            sock.off("messages_read", handleMessagesRead);
            sock.off("user_typing", handleUserTyping);
            sock.off("message_updated", handleMessageUpdated);
            sock.off("messages_deleted_for_me", handleMessagesDeletedForMe);
            sock.off("messages_deleted_for_everyone", handleMessagesDeletedForEveryone);
            sock.off("message_reaction_updated", handleReactionUpdated);
            sock.off("message_pinned_updated", handlePinnedUpdated);
            sock.off("new_chat", handleNewChat);
            sock.off("new_request", handleNewRequest);
            window.removeEventListener("online", handleWindowOnline);
            window.removeEventListener("offline", handleWindowOffline);
            disconnectSocket();
            socketRef.current = null;
            setSocketConnected(false);
            setConnectionStatus("disconnected");
            setOnlineUsers(new Set());
            setLastSeenMap({});
            setTypingUsers({});
        };
    }, [isAuthenticated, loadChats, loadMessages]);

    // Load chats when authenticated
    useEffect(() => {
        if (isAuthenticated) {
            loadChats();
            loadRequests();
        } else {
            setChats([]);
            setMessages([]);
            setRequests([]);
            setActiveChat(null);
            setLastSeenMap({});
            setTypingUsers({});
        }
    }, [isAuthenticated, loadChats, loadRequests]);

    const markChatRead = useCallback((chatId) => {
        if (!chatId) return;
        const sock = socketRef.current || getSocket();
        if (sock) {
            sock.emit("mark_read", { chatId });
        }
        setChats((prev) =>
            prev.map((c) => (Number(c.id) === Number(chatId) ? { ...c, unread_count: 0 } : c))
        );
    }, []);

    const switchChat = useCallback(
        async (chat) => {
            setActiveChat(chat);
            if (chat?.id) {
                const sock = socketRef.current || getSocket();
                if (sock) {
                    sock.emit("join_chat", chat.id);
                }
                await loadMessages(chat.id);
                markChatRead(chat.id);
            } else {
                setMessages([]);
            }
        },
        [loadMessages, markChatRead]
    );

    const sendMessage = useCallback((chatId, content, { replyToId = null, isForwarded = false } = {}) => {
        const sock = socketRef.current || getSocket();
        if (sock && content?.trim()) {
            sock.emit("send_message", {
                chatId,
                content: content.trim(),
                replyToId,
                isForwarded,
            });
        }
    }, []);

    const forwardMessages = useCallback((messageIds, targetChatIds) => {
        const sock = socketRef.current || getSocket();
        if (sock && messageIds?.length && targetChatIds?.length) {
            sock.emit("forward_messages", { messageIds, targetChatIds });
        }
    }, []);

    const editMessage = useCallback((messageId, content) => {
        const sock = socketRef.current || getSocket();
        if (sock && content?.trim()) {
            sock.emit("edit_message", { messageId, content: content.trim() });
        }
    }, []);

    const deleteForMe = useCallback((messageIds) => {
        const sock = socketRef.current || getSocket();
        const ids = Array.isArray(messageIds) ? messageIds : [messageIds];
        if (sock && ids.length > 0) {
            sock.emit("delete_for_me", { messageIds: ids });
        }
    }, []);

    const deleteForEveryone = useCallback((messageIds) => {
        const sock = socketRef.current || getSocket();
        const ids = Array.isArray(messageIds) ? messageIds : [messageIds];
        if (sock && ids.length > 0) {
            sock.emit("delete_for_everyone", { messageIds: ids });
        }
    }, []);

    const deleteMessage = useCallback(
        (messageId) => {
            deleteForEveryone([messageId]);
        },
        [deleteForEveryone]
    );

    const reactToMessage = useCallback((messageId, emoji) => {
        const sock = socketRef.current || getSocket();
        if (sock && messageId && emoji) {
            sock.emit("react_message", { messageId, emoji });
        }
    }, []);

    const pinMessage = useCallback((messageId) => {
        const sock = socketRef.current || getSocket();
        if (sock && messageId) {
            sock.emit("pin_message", { messageId });
        }
    }, []);

    const emitTyping = useCallback((chatId, isTyping) => {
        const sock = socketRef.current || getSocket();
        if (sock && chatId) {
            sock.emit(isTyping ? "typing_start" : "typing_stop", { chatId });
        }
    }, []);

    const sendRequest = useCallback(async (receiverId) => {
        const res = await api.post("/requests", { receiverId });
        return res.data;
    }, []);

    const acceptRequest = useCallback(
        async (requestId) => {
            await api.put(`/requests/${requestId}`);
            setRequests((prev) => prev.filter((r) => r.id !== requestId));
            loadChats();
        },
        [loadChats]
    );

    const rejectRequest = useCallback(async (requestId) => {
        await api.delete(`/requests/${requestId}`);
        setRequests((prev) => prev.filter((r) => r.id !== requestId));
    }, []);

    const addChat = useCallback((chat) => {
        setChats((prev) => {
            if (prev.some((c) => c.id === chat.id)) return prev;
            return [chat, ...prev];
        });
    }, []);

    const removeChat = useCallback(
        async (chatId) => {
            try {
                await api.delete(`/chats/${chatId}`);
                setChats((prev) => prev.filter((c) => c.id !== chatId));
                if (activeChat?.id === chatId) {
                    setActiveChat(null);
                    setMessages([]);
                }
            } catch (err) {
                console.error("Failed to delete chat:", err);
            }
        },
        [activeChat]
    );

    const clearChat = useCallback(
        async (chatId, range = "all") => {
            if (!chatId) return { clearedIds: [], count: 0, range };
            const res = await api.post(`/chats/${chatId}/clear`, { range });
            const clearedIds = res.data?.clearedIds || [];
            if (clearedIds.length > 0 && Number(activeChat?.id) === Number(chatId)) {
                const idSet = new Set(clearedIds.map(Number));
                setMessages((prev) => prev.filter((m) => !idSet.has(Number(m.id))));
            }
            await loadChats();
            return res.data || { clearedIds, count: clearedIds.length, range };
        },
        [activeChat?.id, loadChats]
    );

    const isUserOnline = useCallback(
        (userId) => {
            if (userId === undefined || userId === null) return false;
            return onlineUsers.has(String(userId));
        },
        [onlineUsers]
    );

    const getPartnerLastSeen = useCallback(
        (chat) => {
            if (!chat?.partner_id) return null;
            const key = String(chat.partner_id);
            if (Object.prototype.hasOwnProperty.call(lastSeenMap, key)) {
                return lastSeenMap[key];
            }
            return chat.partner_last_seen ?? null;
        },
        [lastSeenMap]
    );

    const totalUnreadCount = useMemo(
        () => chats.reduce((sum, c) => sum + Number(c.unread_count || 0), 0),
        [chats]
    );

    // Sync browser tab title and OS app badge with unread count (FR-121)
    useEffect(() => {
        if (!isAuthenticated) {
            document.title = "Chattly";
            navigator.clearAppBadge?.().catch(() => {});
            return;
        }
        document.title = totalUnreadCount > 0 ? `(${totalUnreadCount}) Chattly` : "Chattly";
        if (typeof navigator.setAppBadge === "function") {
            if (totalUnreadCount > 0) {
                navigator.setAppBadge(totalUnreadCount).catch(() => {});
            } else {
                navigator.clearAppBadge?.().catch(() => {});
            }
        }
    }, [isAuthenticated, totalUnreadCount]);

    const muteChat = useCallback(async (chatId, durationHours = null) => {
        const res = await api.post(`/notifications/mute/${chatId}`, { durationHours });
        const { is_muted, muted_until } = res.data || { is_muted: true, muted_until: null };
        setChats((prev) =>
            prev.map((c) => (Number(c.id) === Number(chatId) ? { ...c, is_muted, muted_until } : c))
        );
        setActiveChat((prev) =>
            prev && Number(prev.id) === Number(chatId) ? { ...prev, is_muted, muted_until } : prev
        );
    }, []);

    const unmuteChat = useCallback(async (chatId) => {
        await api.delete(`/notifications/mute/${chatId}`);
        setChats((prev) =>
            prev.map((c) => (Number(c.id) === Number(chatId) ? { ...c, is_muted: false, muted_until: null } : c))
        );
        setActiveChat((prev) =>
            prev && Number(prev.id) === Number(chatId) ? { ...prev, is_muted: false, muted_until: null } : prev
        );
    }, []);

    return (
        <ChatContext.Provider
            value={{
                chats,
                setChats,
                activeChat,
                messages,
                requests,
                loadingMessages,
                onlineUsers,
                typingUsers,
                socketConnected,
                connectionStatus,
                totalUnreadCount,
                isUserOnline,
                getPartnerLastSeen,
                switchChat,
                sendMessage,
                forwardMessages,
                editMessage,
                deleteMessage,
                deleteForMe,
                deleteForEveryone,
                reactToMessage,
                pinMessage,
                markChatRead,
                emitTyping,
                muteChat,
                unmuteChat,
                loadMessages,
                loadChats,
                loadRequests,
                sendRequest,
                acceptRequest,
                rejectRequest,
                addChat,
                removeChat,
                clearChat,
            }}
        >
            {children}
        </ChatContext.Provider>
    );
}

export function useChat() {
    const ctx = useContext(ChatContext);
    if (!ctx) throw new Error("useChat must be used within ChatProvider");
    return ctx;
}
