import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from "react";
import { api, getAccessToken } from "../services/api";
import { connectSocket, disconnectSocket, getSocket } from "../services/socket";
import { clearDeliveredNativeNotifications } from "../services/nativePushNotifications";
import {
    getLocalChats,
    saveLocalChats,
    getLocalMessages,
    upsertLocalMessages,
    patchLocalMessages,
    removeLocalMessages,
    removeLocalChat,
    enqueueOutboxMessage,
    getOutboxMessages,
    removeOutboxMessage,
} from "../utils/localMessageStore";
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
    const [syncError, setSyncError] = useState(null);

    const socketRef = useRef(null);
    const activeChatRef = useRef(null);
    const chatsRef = useRef([]);
    const userRef = useRef(null);
    const notifyNewMessageRef = useRef(notifyNewMessage);
    const hasConnectedOnceRef = useRef(false);
    const syncedChatsRef = useRef(new Set());
    const loadChatsInFlightRef = useRef(false);
    const syncRetryTimerRef = useRef(null);
    const syncRetryCountRef = useRef(0);
    const flushOutboxInFlightRef = useRef(false);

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
        const uid = userRef.current?.id;
        if (uid && chatsRef.current.length === 0) {
            const cached = await getLocalChats(uid);
            if (cached.length > 0 && chatsRef.current.length === 0) {
                setChats(cached);
                const seeded = {};
                cached.forEach((c) => {
                    if (c.partner_id) seeded[String(c.partner_id)] = c.partner_last_seen ?? null;
                });
                setLastSeenMap(seeded);
            }
        }

        if (loadChatsInFlightRef.current) return;
        loadChatsInFlightRef.current = true;
        try {
            const res = await api.get("/chats");
            const list = res.data || [];
            setChats(list);
            const seeded = {};
            list.forEach((c) => {
                if (c.partner_id) seeded[String(c.partner_id)] = c.partner_last_seen ?? null;
            });
            setLastSeenMap(seeded);
            setSyncError(null);
            if (userRef.current?.id) {
                saveLocalChats(userRef.current.id, list);
            }
        } catch (err) {
            console.error("Failed to load chats:", err);
            if (typeof navigator === "undefined" || navigator.onLine !== false) {
                setSyncError("Could not sync latest chats — showing saved data.");
            }
        } finally {
            loadChatsInFlightRef.current = false;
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

    const clearSyncRetryTimer = useCallback(() => {
        if (syncRetryTimerRef.current) {
            clearTimeout(syncRetryTimerRef.current);
            syncRetryTimerRef.current = null;
        }
    }, []);

    const mapOutboxRowToMessage = useCallback(
        (item, uid) => ({
            id: item.tempId,
            chat_id: Number(item.chatId),
            sender_id: Number(uid),
            content: item.content,
            reply_to_id: item.replyToId || null,
            is_forwarded: Boolean(item.isForwarded),
            created_at: item.createdAt,
            status: "pending",
            pending: true,
        }),
        []
    );

    const loadMessages = useCallback(async (chatId, { forceSync = false } = {}) => {
        const cid = Number(chatId);
        const uid = userRef.current?.id;

        // 1. Hydrate immediately from phone/browser IndexedDB (< 5ms, works offline) + queued outbox
        const [{ messages: cachedMsgs, syncMeta }, outboxItems] = await Promise.all([
            getLocalMessages(uid, cid),
            getOutboxMessages(uid, cid),
        ]);
        const pendingMsgs = (outboxItems || []).map((item) => mapOutboxRowToMessage(item, uid));
        const hydrated = [...cachedMsgs, ...pendingMsgs];

        if (hydrated.length > 0 && Number(activeChatRef.current?.id) === cid) {
            setMessages(hydrated);
            setLoadingMessages(false);
        } else if (hydrated.length === 0) {
            setLoadingMessages(true);
        }

        // 2. If this chat is already synced in the current live Socket.IO session, skip redundant DB query
        if (!forceSync && syncedChatsRef.current.has(cid) && socketRef.current?.connected && cachedMsgs.length > 0) {
            return;
        }

        try {
            if (syncMeta?.lastMessageId > 0 && cachedMsgs.length > 0) {
                const qs = `afterId=${syncMeta.lastMessageId}&updatedSince=${encodeURIComponent(syncMeta.updatedSince || "")}`;
                const res = await api.get(`/messages/${cid}?${qs}`);
                const delta = res.data || {};
                const changedMsgs = delta.messages || [];
                const removedIds = delta.removedIds || [];

                if (changedMsgs.length > 0) {
                    await upsertLocalMessages(uid, cid, changedMsgs, { updatedSince: delta.serverTime });
                } else if (delta.serverTime) {
                    await upsertLocalMessages(uid, cid, [], { updatedSince: delta.serverTime });
                }
                if (removedIds.length > 0) {
                    await removeLocalMessages(uid, removedIds);
                }

                if (Number(activeChatRef.current?.id) === cid) {
                    const mergedMap = new Map(cachedMsgs.map((m) => [Number(m.id), m]));
                    removedIds.forEach((id) => mergedMap.delete(Number(id)));
                    changedMsgs.forEach((m) => mergedMap.set(Number(m.id), m));
                    const merged = Array.from(mergedMap.values()).sort((a, b) => {
                        const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
                        const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
                        return ta !== tb ? ta - tb : Number(a.id) - Number(b.id);
                    });
                    const latestOutbox = (await getOutboxMessages(uid, cid)).map((it) => mapOutboxRowToMessage(it, uid));
                    setMessages([...merged, ...latestOutbox]);
                }
            } else {
                const res = await api.get(`/messages/${cid}`);
                const data = res.data;
                const fetched = data?.messages ?? data ?? [];
                await upsertLocalMessages(uid, cid, fetched, {
                    updatedSince: data?.serverTime || new Date().toISOString(),
                    replaceChat: true,
                });
                if (Number(activeChatRef.current?.id) === cid) {
                    const latestOutbox = (await getOutboxMessages(uid, cid)).map((it) => mapOutboxRowToMessage(it, uid));
                    setMessages([...fetched, ...latestOutbox]);
                }
            }
            syncedChatsRef.current.add(cid);
            syncRetryCountRef.current = 0;
            clearSyncRetryTimer();
            setSyncError(null);
        } catch (err) {
            console.error("Failed to load messages:", err);
            if (hydrated.length === 0 && Number(activeChatRef.current?.id) === cid) {
                setMessages([]);
            }
            if (typeof navigator === "undefined" || navigator.onLine !== false) {
                setSyncError("Sync failed — showing saved messages.");
                if (syncRetryCountRef.current < 3) {
                    const delays = [3000, 8000, 20000];
                    const waitMs = delays[syncRetryCountRef.current] || 20000;
                    syncRetryCountRef.current += 1;
                    clearSyncRetryTimer();
                    syncRetryTimerRef.current = setTimeout(() => {
                        if (Number(activeChatRef.current?.id) === cid) {
                            loadMessages(cid, { forceSync: true });
                        }
                    }, waitMs);
                }
            }
        } finally {
            setLoadingMessages(false);
        }
    }, [clearSyncRetryTimer, mapOutboxRowToMessage]);

    const flushOutbox = useCallback(async (sock) => {
        const uid = userRef.current?.id;
        if (!uid || !sock?.connected || flushOutboxInFlightRef.current) return;
        flushOutboxInFlightRef.current = true;
        try {
            const queued = await getOutboxMessages(uid);
            for (const item of queued) {
                if (!sock.connected) break;
                sock.emit("send_message", {
                    chatId: item.chatId,
                    content: item.content,
                    replyToId: item.replyToId || null,
                    isForwarded: Boolean(item.isForwarded),
                });
                await removeOutboxMessage(uid, item.tempId);
            }
        } finally {
            flushOutboxInFlightRef.current = false;
        }
    }, []);

    // Connect socket when authenticated + handle auto-reconnection
    useEffect(() => {
        if (!isAuthenticated) {
            disconnectSocket();
            socketRef.current = null;
            hasConnectedOnceRef.current = false;
            syncedChatsRef.current.clear();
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
            setSyncError(null);
            sock.emit("get_online_users");
            flushOutbox(sock);

            // On reconnect after network drop, mark cached chats stale and resync delta
            if (hasConnectedOnceRef.current) {
                syncedChatsRef.current.clear();
                loadChats();
                const current = activeChatRef.current;
                if (current?.id) {
                    sock.emit("join_chat", current.id);
                    loadMessages(current.id, { forceSync: true });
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

            if (currentUser?.id && message?.chat_id) {
                upsertLocalMessages(currentUser.id, message.chat_id, [message], {
                    advanceCursor: syncedChatsRef.current.has(Number(message.chat_id)),
                });
            }

            if (isActive) {
                setMessages((prev) => {
                    if (prev.some((m) => m.id === message.id)) return prev;
                    if (isOwn) {
                        const pendingIdx = prev.findIndex(
                            (m) =>
                                m.pending &&
                                Number(m.chat_id) === Number(message.chat_id) &&
                                m.content === message.content
                        );
                        if (pendingIdx !== -1) {
                            const next = [...prev];
                            next.splice(pendingIdx, 1, message);
                            return next;
                        }
                    }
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
                let changed = false;
                let targetIdx = -1;
                const nextUnread = (chat) => (!isActive && !isOwn ? (chat.unread_count || 0) + 1 : 0);
                const updated = prev.map((chat, i) => {
                    if (Number(chat.id) !== Number(message.chat_id)) return chat;
                    changed = true;
                    targetIdx = i;
                    return {
                        ...chat,
                        last_message: previewText,
                        last_message_time: message.created_at,
                        last_message_sender_id: message.sender_id,
                        last_message_status: message.status || "sent",
                        unread_count: nextUnread(chat),
                    };
                });
                if (!changed) return prev;
                if (targetIdx === 0) return updated;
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
            if (userRef.current?.id) {
                patchLocalMessages(userRef.current.id, messageIds, (m) =>
                    !m.is_read ? { ...m, is_delivered: true, status: "delivered" } : null
                );
            }
            setMessages((prev) => {
                let changed = false;
                const next = prev.map((m) => {
                    if (idSet.has(Number(m.id)) && !m.is_read && (!m.is_delivered || m.status !== "delivered")) {
                        changed = true;
                        return { ...m, is_delivered: true, status: "delivered" };
                    }
                    return m;
                });
                return changed ? next : prev;
            });
            setChats((prev) => {
                let changed = false;
                const next = prev.map((c) => {
                    if (Number(c.id) === Number(chatId) && c.last_message_status === "sent") {
                        changed = true;
                        return { ...c, last_message_status: "delivered" };
                    }
                    return c;
                });
                return changed ? next : prev;
            });
        };

        const handleMessagesRead = ({ chatId, messageIds }) => {
            if (!Array.isArray(messageIds) || messageIds.length === 0) return;
            const idSet = new Set(messageIds.map(Number));
            if (userRef.current?.id) {
                patchLocalMessages(userRef.current.id, messageIds, (m) => ({
                    ...m,
                    is_delivered: true,
                    is_read: true,
                    status: "read",
                }));
            }
            setMessages((prev) => {
                let changed = false;
                const next = prev.map((m) => {
                    if (idSet.has(Number(m.id)) && (!m.is_read || !m.is_delivered || m.status !== "read")) {
                        changed = true;
                        return { ...m, is_delivered: true, is_read: true, status: "read" };
                    }
                    return m;
                });
                return changed ? next : prev;
            });
            setChats((prev) => {
                let changed = false;
                const next = prev.map((c) => {
                    if (Number(c.id) === Number(chatId) && (c.last_message_status !== "read" || Number(c.unread_count || 0) !== 0)) {
                        changed = true;
                        return { ...c, last_message_status: "read", unread_count: 0 };
                    }
                    return c;
                });
                return changed ? next : prev;
            });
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
            if (userRef.current?.id && updatedMsg?.chat_id) {
                upsertLocalMessages(userRef.current.id, updatedMsg.chat_id, [updatedMsg]);
            }
            setMessages((prev) =>
                prev.map((m) => (Number(m.id) === Number(updatedMsg.id) ? updatedMsg : m))
            );
        };

        const handleMessagesDeletedForMe = ({ messageIds }) => {
            if (!Array.isArray(messageIds)) return;
            const idSet = new Set(messageIds.map(Number));
            if (userRef.current?.id) {
                removeLocalMessages(userRef.current.id, messageIds);
            }
            setMessages((prev) => prev.filter((m) => !idSet.has(Number(m.id))));
            loadChats();
        };

        const handleMessagesDeletedForEveryone = ({ chatId, messageIds }) => {
            if (!Array.isArray(messageIds)) return;
            const idSet = new Set(messageIds.map(Number));
            if (userRef.current?.id) {
                patchLocalMessages(userRef.current.id, messageIds, (m) => ({
                    ...m,
                    deleted_for_everyone: true,
                    content: "This message was deleted",
                    message_type: "text",
                    attachments: [],
                    is_pinned: false,
                    reactions: [],
                }));
            }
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
            if (userRef.current?.id) {
                patchLocalMessages(userRef.current.id, [messageId], (m) => ({
                    ...m,
                    reactions: reactions || [],
                }));
            }
            setMessages((prev) =>
                prev.map((m) => (Number(m.id) === Number(messageId) ? { ...m, reactions: reactions || [] } : m))
            );
        };

        const handlePinnedUpdated = ({ messageId, is_pinned, pinned_by, pinned_at }) => {
            if (userRef.current?.id) {
                patchLocalMessages(userRef.current.id, [messageId], (m) => ({
                    ...m,
                    is_pinned,
                    pinned_by,
                    pinned_at,
                }));
            }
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
            } else {
                flushOutbox(sock);
                syncedChatsRef.current.clear();
                loadChats();
                if (activeChatRef.current?.id) {
                    loadMessages(activeChatRef.current.id, { forceSync: true });
                }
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
            clearSyncRetryTimer();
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
    }, [isAuthenticated, loadChats, loadMessages, flushOutbox, clearSyncRetryTimer]);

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
        clearDeliveredNativeNotifications();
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

    const sendMessage = useCallback(
        (chatId, content, { replyToId = null, isForwarded = false } = {}) => {
            const trimmed = content?.trim();
            if (!trimmed || !chatId) return;
            const cid = Number(chatId);
            const uid = userRef.current?.id;
            const sock = socketRef.current || getSocket();

            if (sock?.connected) {
                sock.emit("send_message", {
                    chatId: cid,
                    content: trimmed,
                    replyToId,
                    isForwarded,
                });
                return;
            }

            // Offline fallback: queue in IndexedDB outbox and show pending bubble
            const tempId = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const createdAt = new Date().toISOString();
            const item = {
                tempId,
                chatId: cid,
                content: trimmed,
                replyToId,
                isForwarded,
                createdAt,
            };

            if (uid) {
                enqueueOutboxMessage(uid, item);
            }

            const pendingMsg = mapOutboxRowToMessage(item, uid || 0);
            if (Number(activeChatRef.current?.id) === cid) {
                setMessages((prev) => [...prev, pendingMsg]);
            }
            setChats((prev) => {
                const idx = prev.findIndex((c) => Number(c.id) === cid);
                if (idx === -1) return prev;
                const updated = {
                    ...prev[idx],
                    last_message: trimmed,
                    last_message_time: createdAt,
                    last_message_sender_id: uid,
                    last_message_status: "pending",
                };
                const rest = prev.filter((_, i) => i !== idx);
                return [updated, ...rest];
            });
        },
        [mapOutboxRowToMessage]
    );

    const retrySync = useCallback(() => {
        syncRetryCountRef.current = 0;
        clearSyncRetryTimer();
        setSyncError(null);
        syncedChatsRef.current.clear();
        const sock = socketRef.current || getSocket();
        if (sock && !sock.connected) {
            setConnectionStatus("reconnecting");
            sock.connect();
        } else if (sock?.connected) {
            flushOutbox(sock);
        }
        loadChats();
        if (activeChatRef.current?.id) {
            loadMessages(activeChatRef.current.id, { forceSync: true });
        }
    }, [clearSyncRetryTimer, flushOutbox, loadChats, loadMessages]);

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
                syncedChatsRef.current.delete(Number(chatId));
                if (userRef.current?.id) {
                    removeLocalChat(userRef.current.id, chatId);
                }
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
            if (clearedIds.length > 0 && userRef.current?.id) {
                await removeLocalMessages(userRef.current.id, clearedIds);
            }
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

    const contextValue = useMemo(
        () => ({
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
            syncError,
            retrySync,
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
        }),
        [
            chats,
            activeChat,
            messages,
            requests,
            loadingMessages,
            onlineUsers,
            typingUsers,
            socketConnected,
            connectionStatus,
            syncError,
            retrySync,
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
        ]
    );

    return (
        <ChatContext.Provider value={contextValue}>
            {children}
        </ChatContext.Provider>
    );
}

export function useChat() {
    const ctx = useContext(ChatContext);
    if (!ctx) throw new Error("useChat must be used within ChatProvider");
    return ctx;
}
