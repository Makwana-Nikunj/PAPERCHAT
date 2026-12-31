import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import { useAuth } from "../context/AuthContext";
import { useChat } from "../context/ChatContext";
import { useVideoCall } from "../context/useVideoCall";
import { uploadChatMedia, downloadMediaWithProgress } from "../services/api";
import { MediaLightbox } from "./MediaAttachments";
import MediaManagerModal from "./MediaManagerModal";
import EmojiPicker from "./EmojiPicker";
import MessageItem from "./MessageItem";
import MessageComposer from "./MessageComposer";
import { formatDateLabel, parseUTC, SWIPE_REPLY_THRESHOLD } from "../utils/messageFormat";
import { useHistoryBackOverlay } from "../hooks/useMobileBack";

const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const INITIAL_VISIBLE = 60;
const LOAD_MORE_STEP = 50;
const EMPTY_OBJ = {};

function formatLastSeen(dateStr) {
    if (!dateStr) return "offline";
    const date = parseUTC(dateStr);
    const now = new Date();
    const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (date.toDateString() === now.toDateString()) return `last seen today at ${time}`;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return `last seen yesterday at ${time}`;
    return `last seen ${date.toLocaleDateString([], { month: "short", day: "numeric" })} at ${time}`;
}

export default function ChatThread({ chat, onBack, showBackAlways = false, onStartCall, callStatus = "idle" }) {
    const { user } = useAuth();
    const { setMediaPermissionHelp } = useVideoCall();
    const {
        chats,
        messages,
        loadingMessages,
        loadingOlderMessages,
        hasMoreOlderMap,
        loadOlderMessagesFromServer,
        typingUsers,
        connectionStatus,
        syncError,
        retrySync,
        isUserOnline,
        getPartnerLastSeen,
        sendMessage,
        forwardMessages,
        editMessage,
        deleteForMe,
        deleteForEveryone,
        reactToMessage,
        pinMessage,
        emitTyping,
        muteChat,
        unmuteChat,
        clearChat,
    } = useChat();

    const [editingId, setEditingId] = useState(null);
    const [editContent, setEditContent] = useState("");
    const [replyingTo, setReplyingTo] = useState(null);
    const [menuState, setMenuState] = useState(null); // { msg, x, y, showReactionPicker }
    const [selectionMode, setSelectionMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState(() => new Set());
    const [forwardIds, setForwardIds] = useState(null); // number[] | null
    const [forwardTargetIds, setForwardTargetIds] = useState(() => new Set());
    const [forwardSearch, setForwardSearch] = useState("");
    const [highlightedId, setHighlightedId] = useState(null);
    const [pinnedIndex, setPinnedIndex] = useState(0);
    const [headerMenuView, setHeaderMenuView] = useState(null); // null | "main" | "mute" | "clear"
    const [clearConfirmRange, setClearConfirmRange] = useState(null); // "hour" | "day" | "week" | "all" | null
    const [clearingChat, setClearingChat] = useState(false);
    const [storageFullModalOpen, setStorageFullModalOpen] = useState(false);
    const [swipeReply, setSwipeReply] = useState(null); // { msgId, offsetX }
    const [toast, setToast] = useState("");
    const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);

    // Media upload / download states
    const [activeUploads, setActiveUploads] = useState([]); // { id, label, progress, controller }
    const [downloadProgressMap, setDownloadProgressMap] = useState({});
    const [lightboxItem, setLightboxItem] = useState(null);

    useHistoryBackOverlay(Boolean(lightboxItem), () => setLightboxItem(null));
    useHistoryBackOverlay(storageFullModalOpen, () => setStorageFullModalOpen(false));
    useHistoryBackOverlay(Boolean(forwardIds), () => setForwardIds(null));
    useHistoryBackOverlay(Boolean(clearConfirmRange), () => setClearConfirmRange(null));

    const messagesEndRef = useRef(null);
    const messagesContainerRef = useRef(null);
    const composerRef = useRef(null);
    const messageRefs = useRef({});
    const swipeGestureRef = useRef(null);
    const suppressSwipeClickRef = useRef(false);
    const prevScrollHeightRef = useRef(null);
    const prevVisibleLenRef = useRef(0);
    const prevMessagesLenRef = useRef(0);
    const prevLastMsgIdRef = useRef(null);
    const initialScrolledChatRef = useRef(null);
    const loadingOlderRef = useRef(false);
    const pendingJumpIdRef = useRef(null);
    const messagesRef = useRef(messages);
    const selectionModeRef = useRef(selectionMode);
    const editingIdRef = useRef(editingId);
    const editContentRef = useRef(editContent);
    const userIdRef = useRef(user?.id);

    useEffect(() => {
        messagesRef.current = messages;
    }, [messages]);
    useEffect(() => {
        selectionModeRef.current = selectionMode;
    }, [selectionMode]);
    useEffect(() => {
        editingIdRef.current = editingId;
    }, [editingId]);
    useEffect(() => {
        editContentRef.current = editContent;
    }, [editContent]);
    useEffect(() => {
        userIdRef.current = user?.id;
    }, [user?.id]);

    const partnerOnline = isUserOnline(chat?.partner_id);
    const isPartnerTyping = Boolean(typingUsers[chat?.id]);
    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    const pinnedMessages = useMemo(
        () => messages.filter((m) => m.is_pinned && !m.deleted_for_everyone),
        [messages]
    );

    const activePinned = pinnedMessages.length > 0
        ? pinnedMessages[pinnedIndex % pinnedMessages.length]
        : null;

    const hasMoreOlderOnServer = Boolean(hasMoreOlderMap?.[Number(chat?.id)]);
    const hiddenCount = Math.max(0, messages.length - visibleCount);
    const visibleMessages = useMemo(
        () => (hiddenCount > 0 ? messages.slice(hiddenCount) : messages),
        [messages, hiddenCount]
    );

    // Reset local UI state when switching chats
    useEffect(() => {
        setEditingId(null);
        setReplyingTo(null);
        setMenuState(null);
        setSelectionMode(false);
        setSelectedIds(new Set());
        setForwardIds(null);
        setPinnedIndex(0);
        setHeaderMenuView(null);
        setClearConfirmRange(null);
        setSwipeReply(null);
        setVisibleCount(INITIAL_VISIBLE);
        prevScrollHeightRef.current = null;
        prevVisibleLenRef.current = 0;
        prevMessagesLenRef.current = 0;
        prevLastMsgIdRef.current = null;
        initialScrolledChatRef.current = null;
        loadingOlderRef.current = false;
        pendingJumpIdRef.current = null;
        messageRefs.current = {};
    }, [chat?.id]);

    // Preserve scroll position only after visibleMessages actually expands (safe for both local window & server pagination)
    useLayoutEffect(() => {
        const el = messagesContainerRef.current;
        if (!el || prevScrollHeightRef.current === null) return;
        if (visibleMessages.length <= prevVisibleLenRef.current) return;
        const delta = el.scrollHeight - prevScrollHeightRef.current;
        if (delta > 0) {
            el.scrollTop += delta;
        }
        prevScrollHeightRef.current = null;
        loadingOlderRef.current = false;
    }, [visibleMessages.length]);

    // Scroll inner message list: instant on chat open, smooth ONLY when a new message is appended at the bottom
    useEffect(() => {
        const el = messagesContainerRef.current;
        const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
        const lastMsgId = lastMsg ? String(lastMsg.id) : null;

        if (!el || loadingMessages) {
            prevMessagesLenRef.current = messages.length;
            prevLastMsgIdRef.current = lastMsgId;
            return;
        }

        const prevLen = prevMessagesLenRef.current;
        const prevLastId = prevLastMsgIdRef.current;
        prevMessagesLenRef.current = messages.length;
        prevLastMsgIdRef.current = lastMsgId;

        if (prevScrollHeightRef.current !== null || loadingOlderRef.current) return;

        // Only lock initial scroll once messages actually belong to this chat
        const belongsToChat =
            messages.length > 0 && Number(messages[0]?.chat_id) === Number(chat?.id);
        if (belongsToChat && initialScrolledChatRef.current !== chat?.id) {
            initialScrolledChatRef.current = chat?.id;
            el.scrollTop = el.scrollHeight;
            return;
        }

        // Only auto-scroll when a genuinely new message was appended at the end (never when older messages are prepended)
        const hasNewBottomMessage =
            messages.length > prevLen && prevLen > 0 && lastMsgId !== null && lastMsgId !== prevLastId;
        if (hasNewBottomMessage) {
            const isOwnLast = Number(lastMsg?.sender_id) === Number(userIdRef.current);
            const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
            if (isOwnLast || distanceFromBottom < 200) {
                el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
            }
        }
    }, [messages, loadingMessages, chat?.id]);

    // When partner starts typing, nudge inner list only if already near bottom
    useEffect(() => {
        if (!isPartnerTyping) return;
        const el = messagesContainerRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (distanceFromBottom < 120) {
            el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
        }
    }, [isPartnerTyping]);

    // Handle deferred jumpToMessage after expanding visible window
    useEffect(() => {
        const targetId = pendingJumpIdRef.current;
        if (!targetId) return;
        const el = messageRefs.current[targetId];
        if (!el) return;
        pendingJumpIdRef.current = null;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        setHighlightedId(targetId);
        setTimeout(() => setHighlightedId((prev) => (prev === targetId ? null : prev)), 1500);
    }, [visibleMessages]);

    // Clear active edit/reply state if target message is deleted
    useEffect(() => {
        if (editingId) {
            const target = messages.find((m) => m.id === editingId);
            if (!target || target.deleted_for_everyone) {
                setEditingId(null);
            }
        }
        if (replyingTo) {
            const target = messages.find((m) => m.id === replyingTo.id);
            if (!target || target.deleted_for_everyone) {
                setReplyingTo(null);
            }
        }
    }, [messages, editingId, replyingTo]);

    // Close menu on outside click (only attach listener when a menu is open)
    useEffect(() => {
        if (!menuState && !headerMenuView) return;
        const closeMenu = () => {
            setMenuState(null);
            setHeaderMenuView(null);
        };
        window.addEventListener("click", closeMenu);
        return () => window.removeEventListener("click", closeMenu);
    }, [menuState, headerMenuView]);

    // Cleanup active swipe listeners on unmount
    useEffect(() => {
        return () => {
            if (swipeGestureRef.current) {
                window.removeEventListener("pointermove", swipeGestureRef.current.onMove);
                window.removeEventListener("pointerup", swipeGestureRef.current.onEnd);
                window.removeEventListener("pointercancel", swipeGestureRef.current.onEnd);
                swipeGestureRef.current = null;
            }
        };
    }, [chat?.id]);

    const loadOlderMessages = useCallback(async () => {
        const el = messagesContainerRef.current;
        if (!el || loadingOlderRef.current) return;

        if (messagesRef.current.length > visibleCount) {
            loadingOlderRef.current = true;
            prevScrollHeightRef.current = el.scrollHeight;
            prevVisibleLenRef.current = visibleMessages.length;
            setVisibleCount((prev) => Math.min(messagesRef.current.length, prev + LOAD_MORE_STEP));
            return;
        }

        if (hasMoreOlderOnServer && chat?.id) {
            loadingOlderRef.current = true;
            prevScrollHeightRef.current = el.scrollHeight;
            prevVisibleLenRef.current = visibleMessages.length;
            const added = await loadOlderMessagesFromServer(chat.id);
            if (added > 0) {
                setVisibleCount((prev) => prev + added);
            } else {
                prevScrollHeightRef.current = null;
                loadingOlderRef.current = false;
            }
        }
    }, [visibleCount, visibleMessages.length, hasMoreOlderOnServer, chat?.id, loadOlderMessagesFromServer]);

    const handleContainerScroll = useCallback(() => {
        const el = messagesContainerRef.current;
        if (!el || loadingMessages || loadingOlderRef.current) return;
        if (initialScrolledChatRef.current !== chat?.id) return;
        if (el.scrollTop < 100 && (messagesRef.current.length > visibleCount || hasMoreOlderOnServer)) {
            loadOlderMessages();
        }
    }, [loadingMessages, chat?.id, visibleCount, hasMoreOlderOnServer, loadOlderMessages]);

    const showToast = useCallback((msg) => {
        setToast(msg);
        setTimeout(() => setToast((prev) => (prev === msg ? "" : prev)), 2200);
    }, []);

    const setMessageRef = useCallback((id, el) => {
        if (el) messageRefs.current[id] = el;
        else delete messageRefs.current[id];
    }, []);

    const handleSwipeClickCapture = useCallback((e) => {
        if (suppressSwipeClickRef.current) {
            e.preventDefault();
            e.stopPropagation();
            suppressSwipeClickRef.current = false;
        }
    }, []);

    const handleMessagePointerDown = useCallback((e, msg) => {
        if (selectionModeRef.current || editingIdRef.current === msg.id || msg.deleted_for_everyone) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (e.target?.closest?.("button, a, input, audio, video, form, [data-no-swipe='true']")) return;

        if (swipeGestureRef.current) {
            window.removeEventListener("pointermove", swipeGestureRef.current.onMove);
            window.removeEventListener("pointerup", swipeGestureRef.current.onEnd);
            window.removeEventListener("pointercancel", swipeGestureRef.current.onEnd);
        }

        const gesture = {
            pointerId: e.pointerId,
            msg,
            startX: e.clientX,
            startY: e.clientY,
            active: false,
            cancelled: false,
            lastOffset: 0,
            hapticFired: false,
            onMove: null,
            onEnd: null,
        };

        const cleanup = () => {
            window.removeEventListener("pointermove", gesture.onMove);
            window.removeEventListener("pointerup", gesture.onEnd);
            window.removeEventListener("pointercancel", gesture.onEnd);
            if (swipeGestureRef.current === gesture) {
                swipeGestureRef.current = null;
            }
        };

        gesture.onMove = (moveEvent) => {
            if (moveEvent.pointerId !== gesture.pointerId || gesture.cancelled) return;
            const dx = moveEvent.clientX - gesture.startX;
            const dy = moveEvent.clientY - gesture.startY;

            if (!gesture.active) {
                if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
                    gesture.cancelled = true;
                    cleanup();
                    return;
                }
                if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
                gesture.active = true;
                window.getSelection?.()?.removeAllRanges?.();
            }

            moveEvent.preventDefault();
            const sign = dx >= 0 ? 1 : -1;
            const absDx = Math.abs(dx);
            const damped = absDx <= 52 ? absDx : 52 + (absDx - 52) * 0.35;
            const clampedOffset = sign * Math.min(72, Math.round(damped));
            gesture.lastOffset = clampedOffset;

            if (!gesture.hapticFired && Math.abs(clampedOffset) >= SWIPE_REPLY_THRESHOLD) {
                gesture.hapticFired = true;
                navigator.vibrate?.(12);
            }

            setSwipeReply({ msgId: gesture.msg.id, offsetX: clampedOffset });
        };

        gesture.onEnd = (endEvent) => {
            if (endEvent.pointerId !== gesture.pointerId) return;
            cleanup();
            if (gesture.active) {
                suppressSwipeClickRef.current = true;
                setTimeout(() => {
                    suppressSwipeClickRef.current = false;
                }, 80);

                if (Math.abs(gesture.lastOffset) >= SWIPE_REPLY_THRESHOLD) {
                    setReplyingTo(gesture.msg);
                    setMenuState(null);
                    requestAnimationFrame(() => composerRef.current?.focus());
                }
            }
            setSwipeReply(null);
        };

        swipeGestureRef.current = gesture;
        window.addEventListener("pointermove", gesture.onMove, { passive: false });
        window.addEventListener("pointerup", gesture.onEnd);
        window.addEventListener("pointercancel", gesture.onEnd);
    }, []);

    const startMediaUpload = useCallback(async ({ filesToUpload, caption = "", replyToId = null, isVoice = false, durations = [] }) => {
        if (!chat?.id || filesToUpload.length === 0) return;

        const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const controller = new AbortController();
        const label = isVoice
            ? "Uploading voice message..."
            : filesToUpload.length > 1
              ? `Uploading ${filesToUpload.length} files...`
              : `Uploading ${filesToUpload[0].name}...`;

        setActiveUploads((prev) => [...prev, { id: uploadId, label, progress: 0, controller }]);

        const formData = new FormData();
        filesToUpload.forEach((f) => formData.append("files", f));
        if (caption) formData.append("content", caption);
        if (replyToId) formData.append("replyToId", String(replyToId));
        if (isVoice) formData.append("isVoice", "true");
        if (durations.length > 0) formData.append("durations", JSON.stringify(durations));

        try {
            await uploadChatMedia(chat.id, formData, {
                signal: controller.signal,
                onProgress: (pct) => {
                    setActiveUploads((prev) =>
                        prev.map((u) => (u.id === uploadId ? { ...u, progress: pct } : u))
                    );
                },
            });
        } catch (err) {
            if (err.name === "AbortError") {
                showToast("Upload cancelled");
            } else if (
                err.status === 507 ||
                err.errors?.some((item) => item?.code === "STORAGE_FULL") ||
                /storage is full|quota|credit/i.test(err.message || "")
            ) {
                setStorageFullModalOpen(true);
                showToast("Storage full — delete previous photos or files first");
            } else {
                showToast(err.message || "Media upload failed");
            }
        } finally {
            setActiveUploads((prev) => prev.filter((u) => u.id !== uploadId));
        }
    }, [chat?.id, showToast]);

    const cancelUpload = (uploadId) => {
        setActiveUploads((prev) => {
            const target = prev.find((u) => u.id === uploadId);
            target?.controller?.abort();
            return prev.filter((u) => u.id !== uploadId);
        });
    };

    const handleDownloadMedia = useCallback(async (attachment) => {
        if (!attachment?.url) return;
        setDownloadProgressMap((prev) => ({ ...prev, [attachment.id]: 0 }));
        try {
            const result = await downloadMediaWithProgress(
                attachment.url,
                attachment.file_name || "chattly-media",
                (pct) => {
                    setDownloadProgressMap((prev) => ({ ...prev, [attachment.id]: pct }));
                },
                attachment.mime_type || ""
            );
            if (result?.native && !result?.external) {
                showToast(`Downloading to ${result.folder || "Downloads/Chattly"}...`);
            } else if (!result?.external) {
                showToast("Download complete");
            }
        } catch {
            if (typeof window !== "undefined" && !window.Capacitor?.isNativePlatform?.()) {
                window.open(attachment.url, "_blank", "noopener,noreferrer");
            } else {
                showToast("Download failed — please try again");
            }
        } finally {
            setTimeout(() => {
                setDownloadProgressMap((prev) => {
                    const next = { ...prev };
                    delete next[attachment.id];
                    return next;
                });
            }, 1200);
        }
    }, [showToast]);

    const openMessageMenu = useCallback((e, msg) => {
        if (msg?.pending) return;
        e.preventDefault();
        e.stopPropagation();
        const menuWidth = 256;
        const menuHeight = 340;
        const x = Math.min(e.clientX, window.innerWidth - menuWidth - 12);
        const y = Math.min(e.clientY, window.innerHeight - menuHeight - 12);
        setMenuState({ msg, x: Math.max(12, x), y: Math.max(12, y), showReactionPicker: false });
    }, []);

    const jumpToMessage = useCallback((messageId) => {
        const el = messageRefs.current[messageId];
        if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            setHighlightedId(messageId);
            setTimeout(() => setHighlightedId((prev) => (prev === messageId ? null : prev)), 1500);
            return;
        }
        const list = messagesRef.current;
        const idx = list.findIndex((m) => Number(m.id) === Number(messageId));
        if (idx !== -1) {
            pendingJumpIdRef.current = messageId;
            setVisibleCount((prev) => Math.max(prev, list.length - idx + 10));
        }
    }, []);

    const handleCopyText = async (text) => {
        try {
            await navigator.clipboard.writeText(text);
            showToast("Message copied");
        } catch {
            showToast("Failed to copy");
        }
    };

    const handleEditStart = (msg) => {
        setEditingId(msg.id);
        setEditContent(msg.content);
        setMenuState(null);
    };

    const handleEditSubmit = useCallback((e) => {
        e.preventDefault();
        const id = editingIdRef.current;
        const curr = editContentRef.current;
        if (!id || !curr.trim()) return;
        editMessage(id, curr);
        setEditingId(null);
        setEditContent("");
    }, [editMessage]);

    const handleEditCancel = useCallback(() => {
        setEditingId(null);
    }, []);

    const handleClearReply = useCallback(() => setReplyingTo(null), []);

    const handleFocusScrollToBottom = useCallback(() => {
        setTimeout(() => {
            window.scrollTo(0, 0);
            const el = messagesContainerRef.current;
            if (el) el.scrollTop = el.scrollHeight;
        }, 150);
    }, []);

    const toggleSelectId = useCallback((id) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }, []);

    const exitSelectionMode = () => {
        setSelectionMode(false);
        setSelectedIds(new Set());
    };

    const selectedMessages = useMemo(
        () => (selectedIds.size === 0 ? [] : messages.filter((m) => selectedIds.has(m.id))),
        [messages, selectedIds]
    );

    const canDeleteSelectedForEveryone =
        selectedMessages.length > 0 &&
        selectedMessages.every((m) => m.sender_id === user?.id && !m.deleted_for_everyone);

    const canForwardSelected =
        selectedMessages.length > 0 &&
        selectedMessages.some((m) => !m.deleted_for_everyone);

    const handleBulkCopy = () => {
        const text = selectedMessages
            .filter((m) => !m.deleted_for_everyone)
            .map((m) => m.content)
            .join("\n");
        if (text) handleCopyText(text);
        exitSelectionMode();
    };

    const openForwardModal = (ids) => {
        setForwardIds(ids);
        setForwardTargetIds(new Set());
        setForwardSearch("");
        setMenuState(null);
    };

    const handleConfirmForward = () => {
        if (!forwardIds?.length || forwardTargetIds.size === 0) return;
        forwardMessages(forwardIds, Array.from(forwardTargetIds));
        setForwardIds(null);
        setForwardTargetIds(new Set());
        exitSelectionMode();
        showToast(`Forwarded to ${forwardTargetIds.size} chat${forwardTargetIds.size > 1 ? "s" : ""}`);
    };

    const forwardableChats = useMemo(() => {
        if (!forwardIds) return [];
        if (!forwardSearch.trim()) return chats;
        const q = forwardSearch.toLowerCase();
        return chats.filter((c) => c.partner_name?.toLowerCase().includes(q));
    }, [chats, forwardIds, forwardSearch]);

    const hasAnyDownload = Object.keys(downloadProgressMap).length > 0;

    if (!chat) return null;

    return (
        <main className="h-full flex-1 md:col-span-8 lg:col-span-8 flex flex-col min-h-0 overflow-hidden bg-whatsapp-sand relative">
            {/* Reconnection Banner */}
            {connectionStatus !== "connected" && (
                <div className="px-gutter-md py-1.5 bg-light-tertiary-container text-light-on-tertiary-container font-label text-label-sm flex items-center justify-center gap-gutter-xs shrink-0">
                    <span className="material-symbols-outlined text-[16px] animate-spin" aria-hidden="true">sync</span>
                    <span>
                        {connectionStatus === "reconnecting"
                            ? "Connection lost — reconnecting automatically..."
                            : "Offline — waiting for network connection..."}
                    </span>
                </div>
            )}

            {/* Background Sync Error Notice */}
            {connectionStatus === "connected" && syncError && (
                <div className="px-gutter-md py-1.5 bg-light-surface-container-high text-light-on-surface-variant font-label text-label-sm flex items-center justify-center gap-gutter-sm border-b border-light-outline-variant/50 shrink-0">
                    <span>{syncError}</span>
                    <button
                        type="button"
                        onClick={retrySync}
                        className="px-2.5 py-0.5 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm hover:bg-light-primary-container transition-colors cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            )}

            {/* Conversation Header */}
            <div className="sticky top-0 z-20 px-gutter-sm md:px-gutter-lg py-gutter-sm bg-light-primary-container text-light-on-primary md:bg-light-surface-container-low md:text-light-on-surface md:border-b md:border-light-outline-variant/50 flex items-center justify-between gap-gutter-sm shadow-sm md:shadow-none shrink-0">
                <div className="flex items-center gap-gutter-xs md:gap-gutter-md min-w-0">
                    {onBack && (
                        <button
                            type="button"
                            aria-label="Back to chats"
                            onClick={onBack}
                            className={`${showBackAlways ? "inline-flex" : "md:hidden inline-flex"} items-center justify-center w-9 h-9 rounded-full hover:bg-light-on-primary/10 md:hover:bg-light-surface-container-high shrink-0 cursor-pointer`}
                        >
                            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>
                        </button>
                    )}
                    <div className="relative w-9 h-9 md:w-10 md:h-10 rounded-full bg-light-surface-container-lowest md:bg-light-primary-container text-light-primary md:text-light-on-primary flex items-center justify-center shrink-0">
                        <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                            {chat.partner_avatar ? (
                                <img src={chat.partner_avatar} alt={chat.partner_name} className="w-full h-full object-cover" />
                            ) : (
                                <span className="font-title text-title-md">{getInitial(chat.partner_name)}</span>
                            )}
                        </div>
                        {partnerOnline && (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-whatsapp-bright ring-2 ring-light-primary-container md:ring-light-surface-container-low" aria-hidden="true" />
                        )}
                    </div>
                    <div className="flex flex-col min-w-0 pl-1 md:pl-0">
                        <h1 className="font-title text-title-md md:text-title-lg truncate">{chat.partner_name}</h1>
                        <span
                            className={`font-label text-label-sm truncate ${
                                isPartnerTyping
                                    ? "text-accent md:text-online font-semibold"
                                    : partnerOnline
                                      ? "text-light-on-primary-container md:text-online"
                                      : "text-light-on-primary/70 md:text-light-on-surface-variant"
                            }`}
                        >
                            {isPartnerTyping
                                ? "typing..."
                                : partnerOnline
                                  ? "online"
                                  : formatLastSeen(getPartnerLastSeen(chat))}
                        </span>
                    </div>
                </div>

                <div className="flex items-center gap-1 shrink-0 relative">
                    {onStartCall && (
                        <>
                            <button
                                type="button"
                                aria-label="Video call"
                                title="Video call"
                                onClick={() => onStartCall("video")}
                                disabled={callStatus !== "idle"}
                                className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-light-on-primary/10 md:text-light-on-surface-variant md:hover:bg-light-surface-container-high transition-colors disabled:opacity-50 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">videocam</span>
                            </button>
                            <button
                                type="button"
                                aria-label="Voice call"
                                title="Voice call"
                                onClick={() => onStartCall("voice")}
                                disabled={callStatus !== "idle"}
                                className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-light-on-primary/10 md:text-light-on-surface-variant md:hover:bg-light-surface-container-high transition-colors disabled:opacity-50 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">call</span>
                            </button>
                        </>
                    )}

                    <div className="relative">
                        <button
                            type="button"
                            aria-label="Chat options"
                            title="More options"
                            onClick={(e) => {
                                e.stopPropagation();
                                setHeaderMenuView((prev) => (prev ? null : "main"));
                            }}
                            className={`relative inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full transition-colors cursor-pointer ${
                                headerMenuView
                                    ? "bg-light-on-primary/20 md:bg-light-surface-container-high"
                                    : "hover:bg-light-on-primary/10 md:text-light-on-surface-variant md:hover:bg-light-surface-container-high"
                            }`}
                        >
                            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">more_vert</span>
                            {(chat.is_muted || selectionMode) && (
                                <span
                                    aria-hidden="true"
                                    className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-whatsapp-bright ring-1 ring-light-surface-container-lowest"
                                />
                            )}
                        </button>

                        {headerMenuView && (
                            <div
                                onClick={(e) => e.stopPropagation()}
                                className="absolute right-0 top-11 z-40 w-52 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant shadow-lg py-1 text-light-on-surface"
                            >
                                {headerMenuView === "main" && (
                                    <>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (chat.is_muted) {
                                                    unmuteChat(chat.id);
                                                    setHeaderMenuView(null);
                                                    showToast("Conversation unmuted");
                                                } else {
                                                    setHeaderMenuView("mute");
                                                }
                                            }}
                                            className="w-full text-left px-3 py-2 font-label text-label-md hover:bg-light-surface-container-low flex items-center justify-between gap-2 cursor-pointer"
                                        >
                                            <span className="inline-flex items-center gap-2">
                                                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                                                    {chat.is_muted ? "notifications_off" : "notifications"}
                                                </span>
                                                <span>{chat.is_muted ? "Unmute notifications" : "Notifications"}</span>
                                            </span>
                                            {!chat.is_muted && (
                                                <span className="material-symbols-outlined text-[16px] text-light-on-surface-variant" aria-hidden="true">
                                                    chevron_right
                                                </span>
                                            )}
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (selectionMode) exitSelectionMode();
                                                else setSelectionMode(true);
                                                setHeaderMenuView(null);
                                            }}
                                            className="w-full text-left px-3 py-2 font-label text-label-md hover:bg-light-surface-container-low flex items-center gap-2 cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">checklist</span>
                                            <span>{selectionMode ? "Cancel selection" : "Select messages"}</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => setHeaderMenuView("clear")}
                                            className="w-full text-left px-3 py-2 font-label text-label-md hover:bg-light-surface-container-low flex items-center justify-between gap-2 cursor-pointer"
                                        >
                                            <span className="inline-flex items-center gap-2">
                                                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">delete_sweep</span>
                                                <span>Clear chat</span>
                                            </span>
                                            <span className="material-symbols-outlined text-[16px] text-light-on-surface-variant" aria-hidden="true">
                                                chevron_right
                                            </span>
                                        </button>
                                    </>
                                )}

                                {headerMenuView === "mute" && (
                                    <>
                                        <button
                                            type="button"
                                            onClick={() => setHeaderMenuView("main")}
                                            className="w-full text-left px-3 py-1.5 font-label text-label-sm text-light-on-surface-variant border-b border-light-outline-variant/40 flex items-center gap-1 hover:bg-light-surface-container-low cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">arrow_back</span>
                                            <span>Notifications</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                muteChat(chat.id, 8);
                                                setHeaderMenuView(null);
                                                showToast("Muted for 8 hours");
                                            }}
                                            className="w-full text-left px-3 py-2 font-label text-label-md hover:bg-light-surface-container-low cursor-pointer"
                                        >
                                            Mute for 8 hours
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                muteChat(chat.id, null);
                                                setHeaderMenuView(null);
                                                showToast("Muted always");
                                            }}
                                            className="w-full text-left px-3 py-2 font-label text-label-md hover:bg-light-surface-container-low cursor-pointer"
                                        >
                                            Mute always
                                        </button>
                                    </>
                                )}

                                {headerMenuView === "clear" && (
                                    <>
                                        <button
                                            type="button"
                                            onClick={() => setHeaderMenuView("main")}
                                            className="w-full text-left px-3 py-1.5 font-label text-label-sm text-light-on-surface-variant border-b border-light-outline-variant/40 flex items-center gap-1 hover:bg-light-surface-container-low cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">arrow_back</span>
                                            <span>Clear chat</span>
                                        </button>
                                        {[
                                            { key: "hour", label: "Last hour" },
                                            { key: "day", label: "Last 24 hours" },
                                            { key: "week", label: "Last 7 days" },
                                            { key: "all", label: "All time", danger: true },
                                        ].map((opt) => (
                                            <button
                                                key={opt.key}
                                                type="button"
                                                onClick={() => {
                                                    setHeaderMenuView(null);
                                                    setClearConfirmRange(opt.key);
                                                }}
                                                className={`w-full text-left px-3 py-2 font-label text-label-md hover:bg-light-surface-container-low cursor-pointer ${
                                                    opt.danger ? "text-light-error" : "text-light-on-surface"
                                                }`}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Pinned Message Banner */}
            {activePinned && (
                <div className="px-gutter-md md:px-gutter-lg py-2 bg-light-surface-container-lowest/95 border-b border-light-outline-variant/50 flex items-center justify-between gap-gutter-sm shrink-0">
                    <button
                        type="button"
                        onClick={() => {
                            jumpToMessage(activePinned.id);
                            if (pinnedMessages.length > 1) {
                                setPinnedIndex((prev) => (prev + 1) % pinnedMessages.length);
                            }
                        }}
                        className="flex-1 min-w-0 flex items-center gap-gutter-sm text-left cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[18px] text-light-primary shrink-0" aria-hidden="true">push_pin</span>
                        <div className="min-w-0 flex-1">
                            <span className="font-label text-label-sm text-light-primary block">
                                Pinned Message {pinnedMessages.length > 1 ? `(${(pinnedIndex % pinnedMessages.length) + 1}/${pinnedMessages.length})` : ""}
                            </span>
                            <span className="font-body text-body-md text-light-on-surface truncate block">
                                {activePinned.content}
                            </span>
                        </div>
                    </button>
                    <button
                        type="button"
                        aria-label="Unpin message"
                        title="Unpin"
                        onClick={() => pinMessage(activePinned.id)}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high cursor-pointer shrink-0"
                    >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
                    </button>
                </div>
            )}

            {/* Windowed Message List */}
            <div
                ref={messagesContainerRef}
                onScroll={handleContainerScroll}
                style={{ overflowAnchor: "none" }}
                className="flex-1 min-h-0 px-gutter-sm md:px-gutter-lg py-gutter-sm flex flex-col gap-[3px] overflow-y-auto overflow-x-hidden overscroll-contain"
            >
                {loadingMessages ? (
                    <div className="flex-1 flex items-center justify-center">
                        <div className="w-8 h-8 rounded-full border-3 border-light-outline-variant border-t-light-primary animate-spin" />
                    </div>
                ) : messages.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center">
                        <span className="font-body text-body-md px-4 py-2 rounded-full bg-light-surface-container-lowest/85 text-light-on-surface-variant shadow-sm">
                            No messages yet — say hello!
                        </span>
                    </div>
                ) : (
                    <>
                        {(hiddenCount > 0 || hasMoreOlderOnServer) && (
                            <div className="flex justify-center py-1 shrink-0">
                                <button
                                    type="button"
                                    disabled={loadingOlderMessages}
                                    onClick={loadOlderMessages}
                                    className="px-3.5 py-1 rounded-full bg-light-surface-container-lowest/90 hover:bg-light-surface-container-lowest text-light-primary border border-light-outline-variant/60 font-label text-label-sm shadow-xs cursor-pointer transition-colors disabled:opacity-60"
                                >
                                    {loadingOlderMessages
                                        ? "Loading older messages..."
                                        : hiddenCount > 0
                                          ? `Load older messages (${hiddenCount})`
                                          : "Load older messages"}
                                </button>
                            </div>
                        )}

                        {visibleMessages.map((msg, idx) => {
                            const prevMsg = idx > 0 ? visibleMessages[idx - 1] : null;
                            const dateLabel = formatDateLabel(msg.created_at);
                            const prevDateLabel = prevMsg ? formatDateLabel(prevMsg.created_at) : null;
                            const showDatePill = idx === 0 || dateLabel !== prevDateLabel;
                            const isEditing = editingId === msg.id;

                            return (
                                <MessageItem
                                    key={msg.id}
                                    msg={msg}
                                    userId={user?.id}
                                    isOwn={Number(msg.sender_id) === Number(user?.id)}
                                    showDatePill={showDatePill}
                                    dateLabel={dateLabel}
                                    selectionMode={selectionMode}
                                    isSelected={selectedIds.has(msg.id)}
                                    isHighlighted={highlightedId === msg.id}
                                    isEditing={isEditing}
                                    editContent={isEditing ? editContent : ""}
                                    swipeOffset={swipeReply?.msgId === msg.id ? swipeReply.offsetX : 0}
                                    downloadProgressMap={hasAnyDownload && msg.attachments?.length ? downloadProgressMap : EMPTY_OBJ}
                                    setMessageRef={setMessageRef}
                                    onPointerDown={handleMessagePointerDown}
                                    onClickCapture={handleSwipeClickCapture}
                                    onToggleSelect={toggleSelectId}
                                    onOpenMenu={openMessageMenu}
                                    onJumpToMessage={jumpToMessage}
                                    onEditContentChange={setEditContent}
                                    onEditSubmit={handleEditSubmit}
                                    onEditCancel={handleEditCancel}
                                    onReact={reactToMessage}
                                    onOpenLightbox={setLightboxItem}
                                    onDownload={handleDownloadMedia}
                                />
                            );
                        })}
                    </>
                )}

                {/* Live Typing Bubble */}
                {isPartnerTyping && (
                    <div className="flex items-start self-start">
                        <div className="px-gutter-md py-2.5 rounded-lg rounded-tl-none bg-light-surface-container-lowest shadow-sm flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-light-outline animate-bounce" style={{ animationDelay: "0ms" }} />
                            <span className="w-2 h-2 rounded-full bg-light-outline animate-bounce" style={{ animationDelay: "150ms" }} />
                            <span className="w-2 h-2 rounded-full bg-light-outline animate-bounce" style={{ animationDelay: "300ms" }} />
                        </div>
                    </div>
                )}

                <div ref={messagesEndRef} />
            </div>

            {/* Active Upload Progress Bars */}
            {activeUploads.length > 0 && (
                <div className="px-gutter-md py-2 bg-light-surface-container-low border-t border-light-outline-variant/50 flex flex-col gap-1.5 shrink-0">
                    {activeUploads.map((up) => (
                        <div key={up.id} className="flex items-center gap-gutter-sm">
                            <span className="material-symbols-outlined text-[18px] text-light-primary shrink-0" aria-hidden="true">cloud_upload</span>
                            <div className="flex-1 min-w-0 flex flex-col gap-1">
                                <div className="flex items-center justify-between gap-2 font-label text-label-sm">
                                    <span className="truncate text-light-on-surface">{up.label}</span>
                                    <span className="font-mono text-light-primary shrink-0">{up.progress}%</span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-light-outline-variant/40 overflow-hidden">
                                    <div
                                        className="h-full bg-light-primary transition-all duration-150"
                                        style={{ width: `${up.progress}%` }}
                                    />
                                </div>
                            </div>
                            <button
                                type="button"
                                aria-label="Cancel upload"
                                title="Cancel upload"
                                onClick={() => cancelUpload(up.id)}
                                className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-light-error-container text-light-on-error-container hover:opacity-85 cursor-pointer shrink-0"
                            >
                                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {/* Multi-select Action Bar OR Isolated Composer */}
            {selectionMode ? (
                <div className="px-gutter-md py-gutter-sm bg-light-surface-container-low border-t border-light-outline-variant/60 flex items-center justify-between gap-gutter-sm shrink-0">
                    <div className="flex items-center gap-gutter-sm">
                        <button
                            type="button"
                            aria-label="Cancel selection"
                            onClick={exitSelectionMode}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-full hover:bg-light-surface-container-high text-light-on-surface-variant cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
                        </button>
                        <span className="font-title text-title-md text-light-on-surface">
                            {selectedIds.size} selected
                        </span>
                    </div>

                    <div className="flex items-center gap-gutter-xs flex-wrap justify-end">
                        <button
                            type="button"
                            disabled={selectedMessages.length === 0}
                            onClick={handleBulkCopy}
                            title="Copy selected"
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-high disabled:opacity-40 cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">content_copy</span>
                            <span className="hidden sm:inline">Copy</span>
                        </button>
                        <button
                            type="button"
                            disabled={!canForwardSelected}
                            onClick={() => openForwardModal(selectedMessages.filter((m) => !m.deleted_for_everyone).map((m) => m.id))}
                            title="Forward selected"
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-high disabled:opacity-40 cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">forward</span>
                            <span className="hidden sm:inline">Forward</span>
                        </button>
                        <button
                            type="button"
                            disabled={selectedIds.size === 0}
                            onClick={() => {
                                deleteForMe(Array.from(selectedIds));
                                exitSelectionMode();
                            }}
                            title="Delete for me"
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-high disabled:opacity-40 cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">delete_outline</span>
                            <span className="hidden sm:inline">Delete for me</span>
                        </button>
                        {canDeleteSelectedForEveryone && (
                            <button
                                type="button"
                                onClick={() => {
                                    deleteForEveryone(Array.from(selectedIds));
                                    exitSelectionMode();
                                }}
                                title="Delete for everyone"
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-light-error text-light-on-error font-label text-label-md hover:opacity-90 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">delete_forever</span>
                                <span className="hidden sm:inline">Delete for all</span>
                            </button>
                        )}
                    </div>
                </div>
            ) : (
                <MessageComposer
                    key={chat?.id}
                    ref={composerRef}
                    chatId={chat?.id}
                    chatPartnerName={chat?.partner_name}
                    userId={user?.id}
                    replyingTo={replyingTo}
                    onClearReply={handleClearReply}
                    onSendText={sendMessage}
                    onStartMediaUpload={startMediaUpload}
                    onEmitTyping={emitTyping}
                    onToast={showToast}
                    onPermissionHelp={setMediaPermissionHelp}
                    onFocusScrollToBottom={handleFocusScrollToBottom}
                />
            )}

            {/* Message Context / Action Menu */}
            {menuState && (
                menuState.showReactionPicker ? (
                    <div
                        className="fixed z-50"
                        style={{
                            top: Math.max(12, Math.min(menuState.y, window.innerHeight - 310)),
                            left: Math.max(12, Math.min(menuState.x, window.innerWidth - 300)),
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <EmojiPicker
                            onSelect={(emoji) => {
                                reactToMessage(menuState.msg.id, emoji);
                                setMenuState(null);
                            }}
                        />
                    </div>
                ) : (
                <div
                    className="fixed z-50 w-64 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant shadow-xl overflow-hidden py-1"
                    style={{ top: menuState.y, left: menuState.x }}
                    onClick={(e) => e.stopPropagation()}
                >
                    {!menuState.msg.deleted_for_everyone && (
                        <>
                            <div className="px-gutter-sm py-1.5 border-b border-light-outline-variant/40 flex items-center justify-between gap-0.5">
                                {QUICK_EMOJIS.map((emoji) => (
                                    <button
                                        key={emoji}
                                        type="button"
                                        onClick={() => {
                                            reactToMessage(menuState.msg.id, emoji);
                                            setMenuState(null);
                                        }}
                                        className="w-7 h-7 rounded-full hover:bg-light-surface-container-high flex items-center justify-center text-base cursor-pointer transition-transform hover:scale-110"
                                    >
                                        {emoji}
                                    </button>
                                ))}
                                <button
                                    type="button"
                                    aria-label="More reaction emojis"
                                    title="More emojis"
                                    onClick={() => setMenuState((prev) => (prev ? { ...prev, showReactionPicker: true } : prev))}
                                    className="w-7 h-7 rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container-high flex items-center justify-center cursor-pointer transition-colors shrink-0"
                                >
                                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">add</span>
                                </button>
                            </div>

                            <button
                                type="button"
                                onClick={() => {
                                    setReplyingTo(menuState.msg);
                                    setMenuState(null);
                                    composerRef.current?.focus();
                                }}
                                className="w-full text-left px-gutter-md py-2 font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[17px]" aria-hidden="true">reply</span>
                                <span>Reply</span>
                            </button>

                            {menuState.msg.content && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        handleCopyText(menuState.msg.content);
                                        setMenuState(null);
                                    }}
                                    className="w-full text-left px-gutter-md py-2 font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                                >
                                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">content_copy</span>
                                    <span>Copy</span>
                                </button>
                            )}

                            <button
                                type="button"
                                onClick={() => openForwardModal([menuState.msg.id])}
                                className="w-full text-left px-gutter-md py-2 font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[17px]" aria-hidden="true">forward</span>
                                <span>Forward</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    pinMessage(menuState.msg.id);
                                    setMenuState(null);
                                }}
                                className="w-full text-left px-gutter-md py-2 font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[17px]" aria-hidden="true">push_pin</span>
                                <span>{menuState.msg.is_pinned ? "Unpin" : "Pin"}</span>
                            </button>

                            {Number(menuState.msg.sender_id) === Number(user?.id) && (
                                <button
                                    type="button"
                                    onClick={() => handleEditStart(menuState.msg)}
                                    className="w-full text-left px-gutter-md py-2 font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                                >
                                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">edit</span>
                                    <span>Edit</span>
                                </button>
                            )}
                        </>
                    )}

                    <button
                        type="button"
                        onClick={() => {
                            setSelectionMode(true);
                            setSelectedIds(new Set([menuState.msg.id]));
                            setMenuState(null);
                        }}
                        className="w-full text-left px-gutter-md py-2 font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">checklist</span>
                        <span>Select</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            deleteForMe([menuState.msg.id]);
                            setMenuState(null);
                        }}
                        className="w-full text-left px-gutter-md py-2 font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[17px]" aria-hidden="true">delete_outline</span>
                        <span>Delete for me</span>
                    </button>

                    {Number(menuState.msg.sender_id) === Number(user?.id) && !menuState.msg.deleted_for_everyone && (
                        <button
                            type="button"
                            onClick={() => {
                                deleteForEveryone([menuState.msg.id]);
                                setMenuState(null);
                            }}
                            className="w-full text-left px-gutter-md py-2 font-label text-label-md text-light-error hover:bg-light-error-container/40 flex items-center gap-gutter-sm cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[17px]" aria-hidden="true">delete_forever</span>
                            <span>Delete for everyone</span>
                        </button>
                    )}
                </div>
                )
            )}

            {/* Forward Modal */}
            {forwardIds && (
                <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-gutter-md">
                    <div className="w-full max-w-md rounded-lg bg-light-surface-container-lowest border border-light-outline-variant shadow-xl overflow-hidden flex flex-col max-h-[80vh]">
                        <div className="px-gutter-lg py-gutter-md bg-light-primary-container text-light-on-primary flex items-center justify-between">
                            <h2 className="font-headline text-headline-md">Forward {forwardIds.length > 1 ? `${forwardIds.length} messages` : "message"}</h2>
                            <button
                                type="button"
                                aria-label="Close forward dialog"
                                onClick={() => setForwardIds(null)}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-full hover:bg-light-on-primary/10 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
                            </button>
                        </div>

                        <div className="p-gutter-md border-b border-light-outline-variant/40">
                            <input
                                type="search"
                                placeholder="Search chats..."
                                value={forwardSearch}
                                onChange={(e) => setForwardSearch(e.target.value)}
                                className="w-full px-gutter-md py-gutter-sm rounded-full bg-light-surface-container-low text-light-on-surface border border-light-outline-variant/50 focus:border-light-primary focus:outline-none font-body text-body-md"
                            />
                        </div>

                        <ul className="flex-1 overflow-y-auto divide-y divide-light-surface-container">
                            {forwardableChats.map((c) => {
                                const checked = forwardTargetIds.has(c.id);
                                return (
                                    <li key={c.id}>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setForwardTargetIds((prev) => {
                                                    const next = new Set(prev);
                                                    if (next.has(c.id)) next.delete(c.id);
                                                    else next.add(c.id);
                                                    return next;
                                                });
                                            }}
                                            className="w-full px-gutter-md py-gutter-sm flex items-center gap-gutter-md hover:bg-light-surface-container-low text-left cursor-pointer"
                                        >
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                readOnly
                                                className="w-4 h-4 accent-light-primary pointer-events-none"
                                            />
                                            <div className="w-10 h-10 rounded-full bg-light-primary-container text-light-on-primary flex items-center justify-center overflow-hidden shrink-0">
                                                {c.partner_avatar ? (
                                                    <img src={c.partner_avatar} alt={c.partner_name} className="w-full h-full object-cover" />
                                                ) : (
                                                    <span className="font-title text-title-md">{getInitial(c.partner_name)}</span>
                                                )}
                                            </div>
                                            <span className="font-title text-title-md text-light-on-surface truncate">
                                                {c.partner_name}
                                            </span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>

                        <div className="p-gutter-md bg-light-surface-container-low border-t border-light-outline-variant/40 flex items-center justify-end gap-gutter-sm">
                            <button
                                type="button"
                                onClick={() => setForwardIds(null)}
                                className="px-gutter-md py-gutter-sm rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-md cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                disabled={forwardTargetIds.size === 0}
                                onClick={handleConfirmForward}
                                className="inline-flex items-center gap-1 px-gutter-lg py-gutter-sm rounded-full bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-primary-container disabled:opacity-40 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">send</span>
                                <span>Forward ({forwardTargetIds.size})</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Clear Chat Confirmation Modal */}
            {clearConfirmRange && (
                <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-gutter-md">
                    <div className="w-full max-w-sm rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-xl overflow-hidden flex flex-col">
                        <div className="px-gutter-lg py-gutter-md bg-light-primary-container text-light-on-primary flex items-center justify-between">
                            <h2 className="font-headline text-headline-md">Clear chat?</h2>
                            <button
                                type="button"
                                aria-label="Close clear chat dialog"
                                onClick={() => setClearConfirmRange(null)}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-full hover:bg-light-on-primary/10 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
                            </button>
                        </div>
                        <div className="p-gutter-lg flex flex-col gap-gutter-md">
                            <p className="font-body text-body-md text-light-on-surface">
                                Clear messages from{" "}
                                <strong>
                                    {clearConfirmRange === "hour"
                                        ? "the last hour"
                                        : clearConfirmRange === "day"
                                          ? "the last 24 hours"
                                          : clearConfirmRange === "week"
                                            ? "the last 7 days"
                                            : "all time"}
                                </strong>
                                ? This clears messages only for you.
                            </p>
                            <div className="flex items-center justify-end gap-gutter-sm">
                                <button
                                    type="button"
                                    disabled={clearingChat}
                                    onClick={() => setClearConfirmRange(null)}
                                    className="px-gutter-md py-gutter-sm rounded-full bg-light-surface-container-low border border-light-outline-variant text-light-on-surface font-label text-label-md cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    disabled={clearingChat}
                                    onClick={async () => {
                                        if (!chat?.id) return;
                                        const range = clearConfirmRange;
                                        setClearingChat(true);
                                        try {
                                            const result = await clearChat(chat.id, range);
                                            const count = result?.count ?? 0;
                                            setClearConfirmRange(null);
                                            showToast(
                                                count > 0
                                                    ? `Cleared ${count} message${count > 1 ? "s" : ""}`
                                                    : "No messages in that timeframe"
                                            );
                                        } catch (err) {
                                            showToast(err?.message || "Failed to clear chat");
                                        } finally {
                                            setClearingChat(false);
                                        }
                                    }}
                                    className="px-gutter-lg py-gutter-sm rounded-full bg-light-error text-light-on-error font-label text-label-md hover:opacity-90 disabled:opacity-50 cursor-pointer"
                                >
                                    {clearingChat ? "Clearing..." : "Clear"}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Lightbox Preview */}
            <MediaLightbox
                item={lightboxItem}
                onClose={() => setLightboxItem(null)}
                onDownload={handleDownloadMedia}
                downloadProgress={lightboxItem ? downloadProgressMap[lightboxItem.id] : undefined}
            />

            {/* Cloud Storage Cleanup Modal */}
            <MediaManagerModal
                open={storageFullModalOpen}
                onClose={() => setStorageFullModalOpen(false)}
                storageFullPrompt={true}
                onDeleted={() => showToast("Removed file from cloud storage")}
            />

            {/* Toast feedback */}
            {toast && (
                <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-light-inverse-surface text-light-inverse-on-surface font-label text-label-md shadow-lg">
                    {toast}
                </div>
            )}
        </main>
    );
}
