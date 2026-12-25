import { useState, useEffect, useRef, useMemo } from "react";
import { useAuth } from "../context/AuthContext";
import { useChat } from "../context/ChatContext";
import { useVideoCall } from "../context/useVideoCall";
import LinkifiedText from "./LinkifiedText";
import { uploadChatMedia, downloadMediaWithProgress } from "../services/api";
import { MessageAttachments, MediaLightbox } from "./MediaAttachments";
import MediaManagerModal from "./MediaManagerModal";
import EmojiPicker from "./EmojiPicker";
import { useHistoryBackOverlay } from "../hooks/useMobileBack";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB Cloudinary free tier image cap
const MAX_VIDEO_AUDIO_BYTES = 100 * 1024 * 1024; // 100 MB Cloudinary free tier video/audio cap

const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

function parseUTC(dateStr) {
    if (!dateStr) return new Date();
    const s = String(dateStr);
    if (!s.endsWith("Z") && !s.includes("+") && !/\d{2}:\d{2}$/.test(s.slice(-6))) {
        return new Date(s + "Z");
    }
    return new Date(s);
}

function formatTime(dateStr) {
    return parseUTC(dateStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDateLabel(dateStr) {
    const date = parseUTC(dateStr);
    const now = new Date();
    if (date.toDateString() === now.toDateString()) return "Today";
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
    return date.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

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

function MessageStatusTicks({ status, isDelivered, isRead }) {
    if (status === "pending") {
        return (
            <span className="material-symbols-outlined text-[15px] text-light-on-surface-variant" title="Waiting for network" aria-label="Waiting for network">
                schedule
            </span>
        );
    }
    if (isRead || status === "read") {
        return (
            <span className="material-symbols-outlined text-[15px] text-read-blue" title="Read" aria-label="Read">
                done_all
            </span>
        );
    }
    if (isDelivered || status === "delivered") {
        return (
            <span className="material-symbols-outlined text-[15px] text-light-on-surface-variant" title="Delivered" aria-label="Delivered">
                done_all
            </span>
        );
    }
    return (
        <span className="material-symbols-outlined text-[15px] text-light-on-surface-variant" title="Sent" aria-label="Sent">
            check
        </span>
    );
}

export default function ChatThread({ chat, onBack, showBackAlways = false, onStartCall, callStatus = "idle" }) {
    const { user } = useAuth();
    const { setMediaPermissionHelp } = useVideoCall();
    const {
        chats,
        messages,
        loadingMessages,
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

    const [input, setInput] = useState("");
    const [editingId, setEditingId] = useState(null);
    const [editContent, setEditContent] = useState("");
    const [replyingTo, setReplyingTo] = useState(null);
    const [menuState, setMenuState] = useState(null); // { msg, x, y }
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

    // Media & voice states (FR-44..FR-58)
    const [stagedFiles, setStagedFiles] = useState([]); // { id, file, previewUrl, kind }
    const [activeUploads, setActiveUploads] = useState([]); // { id, label, progress, controller }
    const [downloadProgressMap, setDownloadProgressMap] = useState({});
    const [lightboxItem, setLightboxItem] = useState(null);
    const [isRecording, setIsRecording] = useState(false);
    const [recordingSeconds, setRecordingSeconds] = useState(0);
    const [showEmojiPicker, setShowEmojiPicker] = useState(false);

    useHistoryBackOverlay(Boolean(lightboxItem), () => setLightboxItem(null));
    useHistoryBackOverlay(storageFullModalOpen, () => setStorageFullModalOpen(false));
    useHistoryBackOverlay(Boolean(forwardIds), () => setForwardIds(null));
    useHistoryBackOverlay(Boolean(clearConfirmRange), () => setClearConfirmRange(null));

    const messagesEndRef = useRef(null);
    const messagesContainerRef = useRef(null);
    const inputRef = useRef(null);
    const fileInputRef = useRef(null);
    const messageRefs = useRef({});
    const typingTimeoutRef = useRef(null);
    const isTypingRef = useRef(false);
    const mediaRecorderRef = useRef(null);
    const recordingChunksRef = useRef([]);
    const recordingTimerRef = useRef(null);
    const recordingSecondsRef = useRef(0);
    const recordingStreamRef = useRef(null);
    const swipeGestureRef = useRef(null);
    const suppressSwipeClickRef = useRef(false);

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

    // Reset local UI state when switching chats
    useEffect(() => {
        setInput("");
        setEditingId(null);
        setReplyingTo(null);
        setMenuState(null);
        setSelectionMode(false);
        setSelectedIds(new Set());
        setForwardIds(null);
        setPinnedIndex(0);
        setHeaderMenuView(null);
        setClearConfirmRange(null);
        setShowEmojiPicker(false);
        setSwipeReply(null);
        setStagedFiles((prev) => {
            prev.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
            return [];
        });
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        isTypingRef.current = false;
    }, [chat?.id]);

    // Scroll ONLY the inner message list container on new messages (never outer viewport)
    useEffect(() => {
        const el = messagesContainerRef.current;
        if (!el) return;
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }, [messages.length]);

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

    // Close menu on outside click
    useEffect(() => {
        const closeMenu = () => {
            setMenuState(null);
            setHeaderMenuView(null);
            setShowEmojiPicker(false);
        };
        window.addEventListener("click", closeMenu);
        return () => window.removeEventListener("click", closeMenu);
    }, []);

    // Cleanup typing timer & recorder stream on unmount
    useEffect(() => {
        return () => {
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            if (isTypingRef.current && chat?.id) {
                emitTyping(chat.id, false);
            }
            if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
            if (recordingStreamRef.current) {
                recordingStreamRef.current.getTracks().forEach((t) => t.stop());
            }
            if (swipeGestureRef.current) {
                window.removeEventListener("pointermove", swipeGestureRef.current.onMove);
                window.removeEventListener("pointerup", swipeGestureRef.current.onEnd);
                window.removeEventListener("pointercancel", swipeGestureRef.current.onEnd);
                swipeGestureRef.current = null;
            }
        };
    }, [chat?.id, emitTyping]);

    const SWIPE_REPLY_THRESHOLD = 48;

    const handleMessagePointerDown = (e, msg) => {
        if (selectionMode || editingId === msg.id || msg.deleted_for_everyone) return;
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
                    requestAnimationFrame(() => inputRef.current?.focus());
                }
            }
            setSwipeReply(null);
        };

        swipeGestureRef.current = gesture;
        window.addEventListener("pointermove", gesture.onMove, { passive: false });
        window.addEventListener("pointerup", gesture.onEnd);
        window.addEventListener("pointercancel", gesture.onEnd);
    };

    const showToast = (msg) => {
        setToast(msg);
        setTimeout(() => setToast((prev) => (prev === msg ? "" : prev)), 2200);
    };

    const getFileKind = (file) => {
        const mime = (file.type || "").toLowerCase();
        if (mime.startsWith("image/")) return "image";
        if (mime.startsWith("video/")) return "video";
        if (mime.startsWith("audio/")) return "audio";
        return "file";
    };

    const handleFilesSelected = (e) => {
        const picked = Array.from(e.target.files || []);
        e.target.value = "";
        if (picked.length === 0) return;

        const validFiles = [];
        let oversizedMsg = "";
        for (const file of picked) {
            const kind = getFileKind(file);
            const maxBytes = kind === "image" || kind === "file" ? MAX_IMAGE_BYTES : MAX_VIDEO_AUDIO_BYTES;
            if (file.size > maxBytes) {
                oversizedMsg =
                    kind === "image" || kind === "file"
                        ? `${file.name} exceeds 10 MB image/file limit`
                        : `${file.name} exceeds 100 MB video/audio limit`;
                continue;
            }
            validFiles.push(file);
        }
        if (oversizedMsg) {
            showToast(oversizedMsg);
        }
        if (validFiles.length === 0) return;

        const nextItems = validFiles.slice(0, 10 - stagedFiles.length).map((file, i) => {
            const kind = getFileKind(file);
            return {
                id: `${Date.now()}_${i}_${file.name}`,
                file,
                kind,
                previewUrl: kind === "image" || kind === "video" ? URL.createObjectURL(file) : null,
            };
        });
        if (validFiles.length > nextItems.length) {
            showToast("Maximum 10 attachments per message");
        }
        setStagedFiles((prev) => [...prev, ...nextItems]);
    };

    const removeStagedFile = (id) => {
        setStagedFiles((prev) => {
            const target = prev.find((f) => f.id === id);
            if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
            return prev.filter((f) => f.id !== id);
        });
    };

    const clearStagedFiles = () => {
        setStagedFiles((prev) => {
            prev.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
            return [];
        });
    };

    const startMediaUpload = async ({ filesToUpload, caption = "", replyToId = null, isVoice = false, durations = [] }) => {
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
    };

    const cancelUpload = (uploadId) => {
        setActiveUploads((prev) => {
            const target = prev.find((u) => u.id === uploadId);
            target?.controller?.abort();
            return prev.filter((u) => u.id !== uploadId);
        });
    };

    const handleDownloadMedia = async (attachment) => {
        if (!attachment?.url) return;
        setDownloadProgressMap((prev) => ({ ...prev, [attachment.id]: 0 }));
        try {
            await downloadMediaWithProgress(attachment.url, attachment.file_name || "chattly-media", (pct) => {
                setDownloadProgressMap((prev) => ({ ...prev, [attachment.id]: pct }));
            });
            showToast("Download complete");
        } catch {
            // Fallback open in new tab if CORS blocks stream
            window.open(attachment.url, "_blank", "noopener,noreferrer");
        } finally {
            setTimeout(() => {
                setDownloadProgressMap((prev) => {
                    const next = { ...prev };
                    delete next[attachment.id];
                    return next;
                });
            }, 1200);
        }
    };

    // Voice recorder handlers (FR-48)
    const cleanupRecorderResources = () => {
        if (recordingTimerRef.current) {
            clearInterval(recordingTimerRef.current);
            recordingTimerRef.current = null;
        }
        if (recordingStreamRef.current) {
            recordingStreamRef.current.getTracks().forEach((t) => t.stop());
            recordingStreamRef.current = null;
        }
        mediaRecorderRef.current = null;
        recordingChunksRef.current = [];
        setIsRecording(false);
        setRecordingSeconds(0);
        recordingSecondsRef.current = 0;
    };

    const startRecording = async () => {
        if (!window.isSecureContext) {
            showToast("Voice recording requires HTTPS or localhost");
            return;
        }
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
            showToast("Voice recording is not supported in this browser");
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            recordingStreamRef.current = stream;
            const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
                ? "audio/webm;codecs=opus"
                : MediaRecorder.isTypeSupported("audio/webm")
                  ? "audio/webm"
                  : "";
            const recorder = preferredMime
                ? new MediaRecorder(stream, { mimeType: preferredMime })
                : new MediaRecorder(stream);

            recordingChunksRef.current = [];
            recorder.ondataavailable = (e) => {
                if (e.data && e.data.size > 0) {
                    recordingChunksRef.current.push(e.data);
                }
            };
            mediaRecorderRef.current = recorder;
            recorder.start(200);

            setIsRecording(true);
            setRecordingSeconds(0);
            recordingSecondsRef.current = 0;
            recordingTimerRef.current = setInterval(() => {
                recordingSecondsRef.current += 1;
                setRecordingSeconds(recordingSecondsRef.current);
            }, 1000);
        } catch (err) {
            let micState = "unknown";
            try {
                if (navigator.permissions?.query) {
                    const mp = await navigator.permissions.query({ name: "microphone" });
                    micState = mp.state;
                }
            } catch {
                // ignore
            }
            setMediaPermissionHelp({
                message:
                    err?.name === "NotAllowedError" || micState === "denied"
                        ? "Microphone access is blocked in your browser."
                        : err?.message || "Could not access microphone.",
                errorName: err?.name || "NotAllowedError",
                micState,
                camState: "unknown",
                isSecure: window.isSecureContext,
                callType: "voice",
            });
            showToast("Microphone permission denied");
        }
    };

    const cancelRecording = () => {
        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== "inactive") {
            recorder.onstop = null;
            recorder.stop();
        }
        cleanupRecorderResources();
    };

    const sendRecording = () => {
        const recorder = mediaRecorderRef.current;
        if (!recorder) return;
        const finalDuration = Math.max(1, recordingSecondsRef.current);
        const replyId = replyingTo?.id || null;
        setReplyingTo(null);

        recorder.onstop = () => {
            const mime = recorder.mimeType || "audio/webm";
            const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
            const blob = new Blob(recordingChunksRef.current, { type: mime });
            cleanupRecorderResources();
            if (blob.size > 0) {
                const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: mime });
                startMediaUpload({
                    filesToUpload: [file],
                    replyToId: replyId,
                    isVoice: true,
                    durations: [finalDuration],
                });
            }
        };

        if (recorder.state !== "inactive") {
            recorder.stop();
        } else {
            cleanupRecorderResources();
        }
    };

    const handleInputChange = (e) => {
        const val = e.target.value;
        setInput(val);

        if (!chat?.id) return;
        if (val.trim()) {
            if (!isTypingRef.current) {
                isTypingRef.current = true;
                emitTyping(chat.id, true);
            }
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            typingTimeoutRef.current = setTimeout(() => {
                isTypingRef.current = false;
                emitTyping(chat.id, false);
            }, 2000);
        } else if (isTypingRef.current) {
            isTypingRef.current = false;
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            emitTyping(chat.id, false);
        }
    };

    const handleInsertEmoji = (emoji) => {
        const inputEl = inputRef.current;
        if (!inputEl) {
            setInput((prev) => prev + emoji);
            return;
        }
        const start = inputEl.selectionStart ?? input.length;
        const end = inputEl.selectionEnd ?? input.length;
        const nextVal = input.slice(0, start) + emoji + input.slice(end);
        setInput(nextVal);
        if (chat?.id && !isTypingRef.current) {
            isTypingRef.current = true;
            emitTyping(chat.id, true);
        }
        requestAnimationFrame(() => {
            inputEl.focus();
            const pos = start + emoji.length;
            inputEl.setSelectionRange(pos, pos);
        });
    };

    const handleSend = (e) => {
        e.preventDefault();
        if (!chat?.id) return;
        setShowEmojiPicker(false);

        if (stagedFiles.length > 0) {
            const filesToUpload = stagedFiles.map((s) => s.file);
            const caption = input.trim();
            const replyId = replyingTo?.id || null;
            clearStagedFiles();
            setInput("");
            setReplyingTo(null);
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            if (isTypingRef.current) {
                isTypingRef.current = false;
                emitTyping(chat.id, false);
            }
            startMediaUpload({ filesToUpload, caption, replyToId: replyId });
            return;
        }

        if (!input.trim()) return;

        sendMessage(chat.id, input, { replyToId: replyingTo?.id || null });
        setInput("");
        setReplyingTo(null);

        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        if (isTypingRef.current) {
            isTypingRef.current = false;
            emitTyping(chat.id, false);
        }
        inputRef.current?.focus();
    };

    const openMessageMenu = (e, msg) => {
        if (msg?.pending) return;
        e.preventDefault();
        e.stopPropagation();
        const menuWidth = 256;
        const menuHeight = 340;
        const x = Math.min(e.clientX, window.innerWidth - menuWidth - 12);
        const y = Math.min(e.clientY, window.innerHeight - menuHeight - 12);
        setMenuState({ msg, x: Math.max(12, x), y: Math.max(12, y), showReactionPicker: false });
    };

    const jumpToMessage = (messageId) => {
        const el = messageRefs.current[messageId];
        if (!el) return;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        setHighlightedId(messageId);
        setTimeout(() => setHighlightedId((prev) => (prev === messageId ? null : prev)), 1500);
    };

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

    const handleEditSubmit = (e) => {
        e.preventDefault();
        if (!editContent.trim()) return;
        editMessage(editingId, editContent);
        setEditingId(null);
        setEditContent("");
    };

    const toggleSelectId = (id) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const exitSelectionMode = () => {
        setSelectionMode(false);
        setSelectedIds(new Set());
    };

    const selectedMessages = useMemo(
        () => messages.filter((m) => selectedIds.has(m.id)),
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

    const groupReactions = (reactions = []) => {
        const map = new Map();
        reactions.forEach((r) => {
            if (!map.has(r.emoji)) {
                map.set(r.emoji, { emoji: r.emoji, count: 0, byMe: false });
            }
            const entry = map.get(r.emoji);
            entry.count += 1;
            if (Number(r.user_id) === Number(user?.id)) entry.byMe = true;
        });
        return Array.from(map.values());
    };

    const forwardableChats = chats.filter((c) => {
        if (!forwardSearch.trim()) return true;
        return c.partner_name?.toLowerCase().includes(forwardSearch.toLowerCase());
    });

    if (!chat) return null;

    return (
        <main className="h-full flex-1 md:col-span-8 lg:col-span-8 flex flex-col min-h-0 overflow-hidden bg-whatsapp-sand relative">
            {/* Reconnection Banner (FR-43) */}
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

            {/* Conversation Header (sticky at top on mobile keyboard open) */}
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

            {/* Pinned Message Banner (FR-35) */}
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

            {/* Message List */}
            <div ref={messagesContainerRef} className="flex-1 min-h-0 p-gutter-md md:p-gutter-xl flex flex-col gap-gutter-sm overflow-y-auto overflow-x-hidden overscroll-contain">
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
                    messages.map((msg, idx) => {
                        const isOwn = Number(msg.sender_id) === Number(user?.id);
                        const prevMsg = idx > 0 ? messages[idx - 1] : null;
                        const dateLabel = formatDateLabel(msg.created_at);
                        const prevDateLabel = prevMsg ? formatDateLabel(prevMsg.created_at) : null;
                        const showDatePill = idx === 0 || dateLabel !== prevDateLabel;
                        const groupedReactions = groupReactions(msg.reactions);
                        const isSelected = selectedIds.has(msg.id);
                        const isHighlighted = highlightedId === msg.id;
                        const activeSwipeOffset = swipeReply?.msgId === msg.id ? swipeReply.offsetX : 0;
                        const swipeReady = Math.abs(activeSwipeOffset) >= SWIPE_REPLY_THRESHOLD;
                        const swipeProgress = Math.min(1, Math.abs(activeSwipeOffset) / SWIPE_REPLY_THRESHOLD);

                        return (
                            <div key={msg.id} className="flex flex-col gap-gutter-xs">
                                {showDatePill && (
                                    <div className="flex justify-center my-gutter-xs">
                                        <span className="font-label text-label-sm px-3 py-1 rounded-md bg-light-surface-container-lowest/90 text-light-on-surface-variant shadow-sm uppercase tracking-wide">
                                            {dateLabel}
                                        </span>
                                    </div>
                                )}

                                <div
                                    ref={(el) => {
                                        if (el) messageRefs.current[msg.id] = el;
                                    }}
                                    onPointerDown={(e) => handleMessagePointerDown(e, msg)}
                                    onClickCapture={(e) => {
                                        if (suppressSwipeClickRef.current) {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            suppressSwipeClickRef.current = false;
                                        }
                                    }}
                                    onClick={() => {
                                        if (selectionMode) toggleSelectId(msg.id);
                                    }}
                                    style={{ touchAction: "pan-y" }}
                                    className={`relative group flex items-center gap-gutter-sm rounded-lg transition-colors px-1 py-0.5 ${
                                        selectionMode ? "cursor-pointer" : ""
                                    } ${isSelected ? "bg-accent-soft/60" : ""} ${
                                        isHighlighted ? "ring-2 ring-light-primary bg-accent-soft/50" : ""
                                    }`}
                                >
                                    {activeSwipeOffset !== 0 && (
                                        <div
                                            aria-hidden="true"
                                            style={{
                                                opacity: swipeProgress,
                                                transform: `translateY(-50%) scale(${0.75 + swipeProgress * 0.25})`,
                                            }}
                                            className={`pointer-events-none absolute top-1/2 z-0 w-8 h-8 rounded-full flex items-center justify-center shadow-sm transition-colors ${
                                                activeSwipeOffset > 0 ? "left-2" : "right-2"
                                            } ${
                                                swipeReady
                                                    ? "bg-light-primary text-light-on-primary"
                                                    : "bg-light-surface-container-lowest text-light-on-surface-variant"
                                            }`}
                                        >
                                            <span className="material-symbols-outlined text-[18px]">reply</span>
                                        </div>
                                    )}

                                    {selectionMode && (
                                        <input
                                            type="checkbox"
                                            checked={isSelected}
                                            onChange={() => toggleSelectId(msg.id)}
                                            onClick={(e) => e.stopPropagation()}
                                            aria-label="Select message"
                                            className="w-4 h-4 rounded accent-light-primary shrink-0 cursor-pointer"
                                        />
                                    )}

                                    <div
                                        style={{
                                            transform: activeSwipeOffset ? `translateX(${activeSwipeOffset}px)` : undefined,
                                            transition: activeSwipeOffset ? "none" : "transform 180ms ease-out",
                                        }}
                                        className={`relative z-[1] flex flex-col flex-1 ${
                                            isOwn ? "items-end" : "items-start"
                                        } min-w-0`}
                                    >
                                        <div className={`flex items-center gap-1 max-w-[85%] md:max-w-lg ${isOwn ? "flex-row-reverse" : "flex-row"}`}>
                                            <div
                                                onContextMenu={(e) => openMessageMenu(e, msg)}
                                                className={`px-gutter-md py-gutter-sm rounded-lg shadow-sm flex flex-col gap-1 min-w-0 ${
                                                    isOwn
                                                        ? "rounded-tr-none bg-whatsapp-mint text-on-whatsapp-mint"
                                                        : "rounded-tl-none bg-light-surface-container-lowest text-light-on-surface"
                                                }`}
                                            >
                                                {/* Forwarded indicator (FR-32) */}
                                                {msg.is_forwarded && !msg.deleted_for_everyone && (
                                                    <div className="flex items-center gap-1 text-light-on-surface-variant italic font-label text-label-sm">
                                                        <span className="material-symbols-outlined text-[13px]" aria-hidden="true">forward</span>
                                                        <span>Forwarded</span>
                                                    </div>
                                                )}

                                                {/* Reply quote preview (FR-31) */}
                                                {msg.reply_to && !msg.deleted_for_everyone && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            jumpToMessage(msg.reply_to.id);
                                                        }}
                                                        className="text-left px-2.5 py-1.5 rounded bg-black/5 border-l-3 border-light-primary flex flex-col gap-0.5 cursor-pointer hover:bg-black/10 transition-colors"
                                                    >
                                                        <span className="font-label text-label-sm text-light-primary truncate">
                                                            {Number(msg.reply_to.sender_id) === Number(user?.id) ? "You" : msg.reply_to.sender_name}
                                                        </span>
                                                        <span className="font-body text-body-md text-light-on-surface-variant truncate max-w-xs">
                                                            {msg.reply_to.content}
                                                        </span>
                                                    </button>
                                                )}

                                                {/* Message Content or Inline Edit */}
                                                {editingId === msg.id ? (
                                                    <form onSubmit={handleEditSubmit} className="flex items-center gap-gutter-xs">
                                                        <input
                                                            className="px-2 py-1 rounded bg-light-surface-container-lowest text-light-on-surface border border-light-primary focus:outline-none font-body text-body-md"
                                                            value={editContent}
                                                            onChange={(e) => setEditContent(e.target.value)}
                                                            autoFocus
                                                        />
                                                        <button
                                                            type="submit"
                                                            className="px-2 py-1 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm cursor-pointer"
                                                        >
                                                            Save
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setEditingId(null)}
                                                            className="px-2 py-1 rounded-full bg-light-surface-container text-light-on-surface-variant font-label text-label-sm cursor-pointer"
                                                        >
                                                            Cancel
                                                        </button>
                                                    </form>
                                                ) : msg.deleted_for_everyone ? (
                                                    <div className="flex items-center gap-1.5 text-light-on-surface-variant italic font-body text-body-md">
                                                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">block</span>
                                                        <span>{isOwn ? "You deleted this message" : "This message was deleted"}</span>
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col gap-1.5">
                                                        {msg.attachments?.length > 0 && (
                                                            <MessageAttachments
                                                                attachments={msg.attachments}
                                                                isOwn={isOwn}
                                                                onOpenLightbox={setLightboxItem}
                                                                downloadProgressMap={downloadProgressMap}
                                                                onDownload={handleDownloadMedia}
                                                            />
                                                        )}
                                                        {msg.content && (
                                                            <p className="font-body text-body-md md:text-body-lg break-words whitespace-pre-wrap">
                                                                <LinkifiedText text={msg.content} disabled={selectionMode} />
                                                            </p>
                                                        )}
                                                    </div>
                                                )}

                                                {/* Metadata Row: Pin + Edited + Timestamp + Status Ticks */}
                                                <div className="flex items-center justify-end gap-1 self-end">
                                                    {msg.is_pinned && !msg.deleted_for_everyone && (
                                                        <span className="material-symbols-outlined text-[13px] text-light-primary" title="Pinned" aria-label="Pinned">
                                                            push_pin
                                                        </span>
                                                    )}
                                                    {msg.is_edited && !msg.deleted_for_everyone && (
                                                        <span className="font-label text-label-sm text-light-on-surface-variant italic">
                                                            edited
                                                        </span>
                                                    )}
                                                    <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
                                                        {formatTime(msg.created_at)}
                                                    </span>
                                                    {isOwn && !msg.deleted_for_everyone && (
                                                        <MessageStatusTicks
                                                            status={msg.status}
                                                            isDelivered={msg.is_delivered}
                                                            isRead={msg.is_read}
                                                        />
                                                    )}
                                                </div>
                                            </div>

                                            {/* Hover / Click Menu Button */}
                                            {!selectionMode && !msg.pending && (
                                                <button
                                                    type="button"
                                                    aria-label="Message actions"
                                                    onClick={(e) => openMessageMenu(e, msg)}
                                                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center justify-center w-7 h-7 rounded-full bg-light-surface-container-lowest/80 text-light-on-surface-variant hover:bg-light-surface-container-lowest shadow-sm transition-opacity cursor-pointer shrink-0"
                                                >
                                                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">more_horiz</span>
                                                </button>
                                            )}
                                        </div>

                                        {/* Reactions Row (FR-33) */}
                                        {groupedReactions.length > 0 && !msg.deleted_for_everyone && (
                                            <div className={`flex flex-wrap gap-1 mt-0.5 ${isOwn ? "justify-end" : "justify-start"}`}>
                                                {groupedReactions.map((r) => (
                                                    <button
                                                        key={r.emoji}
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            reactToMessage(msg.id, r.emoji);
                                                        }}
                                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-label-sm font-label shadow-sm border cursor-pointer transition-colors ${
                                                            r.byMe
                                                                ? "bg-accent-soft border-light-primary text-light-primary"
                                                                : "bg-light-surface-container-lowest border-light-outline-variant/60 text-light-on-surface"
                                                        }`}
                                                    >
                                                        <span>{r.emoji}</span>
                                                        {r.count > 1 && <span>{r.count}</span>}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })
                )}

                {/* Live Typing Bubble (FR-27) */}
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

            {/* Active Upload Progress Bars (FR-56 & FR-57) */}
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

            {/* Staged Multi-File Attachment Preview Tray (FR-44, FR-45, FR-47, FR-58) */}
            {stagedFiles.length > 0 && !selectionMode && (
                <div className="px-gutter-md py-2 bg-light-surface-container-low border-t border-light-outline-variant/50 flex items-center gap-gutter-sm overflow-x-auto shrink-0">
                    {stagedFiles.map((item) => (
                        <div
                            key={item.id}
                            className="relative w-20 h-20 rounded-md bg-light-surface-container-lowest border border-light-outline-variant/60 flex flex-col items-center justify-center overflow-hidden shrink-0 p-1"
                        >
                            {item.kind === "image" && item.previewUrl ? (
                                <img src={item.previewUrl} alt={item.file.name} className="w-full h-full object-cover rounded" />
                            ) : item.kind === "video" ? (
                                <div className="flex flex-col items-center justify-center text-light-primary text-center px-1">
                                    <span className="material-symbols-outlined text-[24px]" aria-hidden="true">videocam</span>
                                    <span className="font-label text-[10px] truncate w-16 text-light-on-surface-variant">{item.file.name}</span>
                                </div>
                            ) : (
                                <div className="flex flex-col items-center justify-center text-light-primary text-center px-1">
                                    <span className="material-symbols-outlined text-[24px]" aria-hidden="true">audiotrack</span>
                                    <span className="font-label text-[10px] truncate w-16 text-light-on-surface-variant">{item.file.name}</span>
                                </div>
                            )}
                            <button
                                type="button"
                                aria-label="Remove attachment"
                                onClick={() => removeStagedFile(item.id)}
                                className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[13px]" aria-hidden="true">close</span>
                            </button>
                        </div>
                    ))}
                    {stagedFiles.length < 10 && (
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            aria-label="Add more files"
                            className="w-20 h-20 rounded-md border-2 border-dashed border-light-outline-variant text-light-on-surface-variant hover:border-light-primary hover:text-light-primary flex flex-col items-center justify-center gap-0.5 shrink-0 cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">add</span>
                            <span className="font-label text-[11px]">Add</span>
                        </button>
                    )}
                </div>
            )}

            {/* Reply Preview Banner above Composer (FR-31) */}
            {replyingTo && !selectionMode && (
                <div className="px-gutter-md py-2 bg-light-surface-container-low border-t border-light-outline-variant/50 flex items-center justify-between gap-gutter-sm shrink-0">
                    <div className="flex-1 min-w-0 border-l-3 border-light-primary pl-2.5">
                        <span className="font-label text-label-sm text-light-primary block">
                            Replying to {Number(replyingTo.sender_id) === Number(user?.id) ? "yourself" : replyingTo.sender_name || chat.partner_name}
                        </span>
                        <span className="font-body text-body-md text-light-on-surface-variant truncate block">
                            {replyingTo.content}
                        </span>
                    </div>
                    <button
                        type="button"
                        aria-label="Cancel reply"
                        onClick={() => setReplyingTo(null)}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high cursor-pointer shrink-0"
                    >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
                    </button>
                </div>
            )}

            {/* Multi-select Action Bar (FR-37) OR Bottom Message Composer */}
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
            ) : isRecording ? (
                /* Voice Message Recorder Bar (FR-48) */
                <div className="p-gutter-sm md:px-gutter-md md:py-gutter-sm bg-light-surface-container-low border-t border-light-outline-variant/50 flex items-center justify-between gap-gutter-sm shrink-0">
                    <div className="flex items-center gap-gutter-sm">
                        <span className="w-3 h-3 rounded-full bg-light-error animate-pulse" />
                        <span className="font-mono text-body-md text-light-on-surface tabular-nums">
                            {Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, "0")}
                        </span>
                        <span className="font-body text-body-md text-light-on-surface-variant">
                            Recording voice message...
                        </span>
                    </div>

                    <div className="flex items-center gap-gutter-xs">
                        <button
                            type="button"
                            aria-label="Cancel voice recording"
                            onClick={cancelRecording}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-light-error-container text-light-on-error-container font-label text-label-md hover:opacity-85 cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span>
                            <span>Cancel</span>
                        </button>
                        <button
                            type="button"
                            aria-label="Send voice message"
                            onClick={sendRecording}
                            className="inline-flex items-center justify-center w-11 h-11 md:w-10 md:h-10 rounded-full bg-light-primary text-light-on-primary shadow-md hover:bg-light-primary-container transition-colors cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">send</span>
                        </button>
                    </div>
                </div>
            ) : (
                <form
                    onSubmit={handleSend}
                    className="relative px-2 pt-1 pb-1.5 md:px-gutter-md md:py-gutter-sm md:bg-light-surface-container-low md:border-t md:border-light-outline-variant/50 flex items-center gap-gutter-xs md:gap-gutter-sm shrink-0"
                >
                    <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept="image/*,video/*,audio/*"
                        onChange={handleFilesSelected}
                        hidden
                    />

                    {/* Emoji Picker Popover */}
                    {showEmojiPicker && (
                        <div className="absolute bottom-full left-2 sm:left-4 mb-2 z-40">
                            <EmojiPicker onSelect={handleInsertEmoji} />
                        </div>
                    )}

                    {/* Unified WhatsApp-style Pill Composer: [Attach] [Emoji] [Type a message] [Mic / Send] */}
                    <div className="flex-1 min-w-0 flex items-center gap-1 px-2 py-1 rounded-full bg-light-surface-container-lowest shadow-sm border border-light-outline-variant/40 focus-within:border-light-primary focus-within:ring-2 focus-within:ring-light-primary/20 transition-colors">
                        <button
                            type="button"
                            aria-label="Attach images, videos, or audio"
                            title="Attach media (multiple supported)"
                            onClick={() => {
                                setShowEmojiPicker(false);
                                fileInputRef.current?.click();
                            }}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-low transition-colors shrink-0 cursor-pointer"
                        >
                            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">attach_file</span>
                        </button>

                        <button
                            type="button"
                            aria-label="Insert emoji"
                            title="Emojis"
                            onClick={(e) => {
                                e.stopPropagation();
                                setShowEmojiPicker((prev) => !prev);
                            }}
                            className={`inline-flex items-center justify-center w-9 h-9 rounded-full transition-colors shrink-0 cursor-pointer ${
                                showEmojiPicker
                                    ? "bg-accent-soft text-light-primary"
                                    : "text-light-on-surface-variant hover:bg-light-surface-container-low"
                            }`}
                        >
                            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">sentiment_satisfied</span>
                        </button>

                        <label className="flex-1 min-w-0">
                            <span className="sr-only">Type a message</span>
                            <input
                                ref={inputRef}
                                type="text"
                                placeholder={stagedFiles.length > 0 ? "Add a caption..." : "Type a message"}
                                value={input}
                                onChange={handleInputChange}
                                onFocus={() => {
                                    setShowEmojiPicker(false);
                                    setTimeout(() => {
                                        window.scrollTo(0, 0);
                                        const el = messagesContainerRef.current;
                                        if (el) el.scrollTop = el.scrollHeight;
                                    }, 150);
                                }}
                                className="w-full py-1 px-1 bg-transparent text-light-on-surface placeholder:text-light-on-surface-variant/70 border-0 focus:ring-0 focus:outline-none font-body text-[16px] md:text-body-md"
                            />
                        </label>

                        {input.trim() || stagedFiles.length > 0 ? (
                            <button
                                type="submit"
                                aria-label="Send message"
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-primary text-light-on-primary shadow-xs hover:bg-light-primary-container transition-colors shrink-0 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[19px]" aria-hidden="true">send</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                aria-label="Record voice message"
                                title="Record voice message"
                                onClick={() => {
                                    setShowEmojiPicker(false);
                                    startRecording();
                                }}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-primary transition-colors shrink-0 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">mic</span>
                            </button>
                        )}
                    </div>
                </form>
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
                            {/* Emoji Reaction Picker (FR-33) */}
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
                                    inputRef.current?.focus();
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

            {/* Forward Modal (FR-32) */}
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

            {/* Lightbox Preview (FR-44 & FR-53) */}
            <MediaLightbox
                item={lightboxItem}
                onClose={() => setLightboxItem(null)}
                onDownload={handleDownloadMedia}
                downloadProgress={lightboxItem ? downloadProgressMap[lightboxItem.id] : undefined}
            />

            {/* Cloud Storage Cleanup Modal (shown when upload fails due to full storage) */}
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
