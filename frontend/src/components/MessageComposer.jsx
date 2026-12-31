import { useState, useEffect, useRef, forwardRef, useImperativeHandle } from "react";
import EmojiPicker from "./EmojiPicker";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB Cloudinary free tier image cap
const MAX_VIDEO_AUDIO_BYTES = 100 * 1024 * 1024; // 100 MB Cloudinary free tier video/audio cap

function getFileKind(file) {
    const mime = (file.type || "").toLowerCase();
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("audio/")) return "audio";
    return "file";
}

const MessageComposer = forwardRef(function MessageComposer(
    {
        chatId,
        chatPartnerName,
        userId,
        replyingTo,
        onClearReply,
        onSendText,
        onStartMediaUpload,
        onEmitTyping,
        onToast,
        onPermissionHelp,
        onFocusScrollToBottom,
    },
    ref
) {
    const [input, setInput] = useState("");
    const [stagedFiles, setStagedFiles] = useState([]);
    const [isRecording, setIsRecording] = useState(false);
    const [recordingSeconds, setRecordingSeconds] = useState(0);
    const [showEmojiPicker, setShowEmojiPicker] = useState(false);

    const inputRef = useRef(null);
    const fileInputRef = useRef(null);
    const typingTimeoutRef = useRef(null);
    const isTypingRef = useRef(false);
    const stagedFilesRef = useRef(stagedFiles);
    const mediaRecorderRef = useRef(null);
    const recordingChunksRef = useRef([]);
    const recordingTimerRef = useRef(null);
    const recordingSecondsRef = useRef(0);
    const recordingStreamRef = useRef(null);

    useEffect(() => {
        stagedFilesRef.current = stagedFiles;
    }, [stagedFiles]);

    useImperativeHandle(ref, () => ({
        focus: () => inputRef.current?.focus(),
        closeEmojiPicker: () => setShowEmojiPicker(false),
    }));

    // Revoke staged preview URLs on unmount (component is keyed by chatId in ChatThread)
    useEffect(() => {
        return () => {
            stagedFilesRef.current.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
        };
    }, []);

    // Close emoji picker on outside click (only listen while open)
    useEffect(() => {
        if (!showEmojiPicker) return;
        const closePicker = () => setShowEmojiPicker(false);
        window.addEventListener("click", closePicker);
        return () => window.removeEventListener("click", closePicker);
    }, [showEmojiPicker]);

    // Cleanup typing timer & recorder stream on unmount/chat switch
    useEffect(() => {
        return () => {
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            if (isTypingRef.current && chatId) {
                onEmitTyping(chatId, false);
            }
            if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
            if (recordingStreamRef.current) {
                recordingStreamRef.current.getTracks().forEach((t) => t.stop());
            }
        };
    }, [chatId, onEmitTyping]);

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
        if (oversizedMsg) onToast(oversizedMsg);
        if (validFiles.length === 0) return;

        setStagedFiles((prev) => {
            const remaining = Math.max(0, 10 - prev.length);
            const nextItems = validFiles.slice(0, remaining).map((file, i) => {
                const kind = getFileKind(file);
                return {
                    id: `${Date.now()}_${i}_${file.name}`,
                    file,
                    kind,
                    previewUrl: kind === "image" || kind === "video" ? URL.createObjectURL(file) : null,
                };
            });
            if (validFiles.length > nextItems.length) {
                onToast("Maximum 10 attachments per message");
            }
            return [...prev, ...nextItems];
        });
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
            onToast("Voice recording requires HTTPS or localhost");
            return;
        }
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
            onToast("Voice recording is not supported in this browser");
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
            onPermissionHelp({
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
            onToast("Microphone permission denied");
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
        onClearReply();

        recorder.onstop = () => {
            const mime = recorder.mimeType || "audio/webm";
            const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
            const blob = new Blob(recordingChunksRef.current, { type: mime });
            cleanupRecorderResources();
            if (blob.size > 0) {
                const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: mime });
                onStartMediaUpload({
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

        if (!chatId) return;
        if (val.trim()) {
            if (!isTypingRef.current) {
                isTypingRef.current = true;
                onEmitTyping(chatId, true);
            }
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            typingTimeoutRef.current = setTimeout(() => {
                isTypingRef.current = false;
                onEmitTyping(chatId, false);
            }, 2000);
        } else if (isTypingRef.current) {
            isTypingRef.current = false;
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            onEmitTyping(chatId, false);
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
        if (chatId && !isTypingRef.current) {
            isTypingRef.current = true;
            onEmitTyping(chatId, true);
        }
        requestAnimationFrame(() => {
            inputEl.focus();
            const pos = start + emoji.length;
            inputEl.setSelectionRange(pos, pos);
        });
    };

    const handleSend = (e) => {
        e.preventDefault();
        if (!chatId) return;
        setShowEmojiPicker(false);

        if (stagedFiles.length > 0) {
            const filesToUpload = stagedFiles.map((s) => s.file);
            const caption = input.trim();
            const replyId = replyingTo?.id || null;
            clearStagedFiles();
            setInput("");
            onClearReply();
            if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
            if (isTypingRef.current) {
                isTypingRef.current = false;
                onEmitTyping(chatId, false);
            }
            onStartMediaUpload({ filesToUpload, caption, replyToId: replyId });
            return;
        }

        if (!input.trim()) return;

        onSendText(chatId, input, { replyToId: replyingTo?.id || null });
        setInput("");
        onClearReply();

        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        if (isTypingRef.current) {
            isTypingRef.current = false;
            onEmitTyping(chatId, false);
        }
        inputRef.current?.focus();
    };

    return (
        <>
            {/* Staged Multi-File Attachment Preview Tray */}
            {stagedFiles.length > 0 && (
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

            {/* Reply Preview Banner above Composer */}
            {replyingTo && (
                <div className="px-gutter-md py-2 bg-light-surface-container-low border-t border-light-outline-variant/50 flex items-center justify-between gap-gutter-sm shrink-0">
                    <div className="flex-1 min-w-0 border-l-3 border-light-primary pl-2.5">
                        <span className="font-label text-label-sm text-light-primary block">
                            Replying to {Number(replyingTo.sender_id) === Number(userId) ? "yourself" : replyingTo.sender_name || chatPartnerName}
                        </span>
                        <span className="font-body text-body-md text-light-on-surface-variant truncate block">
                            {replyingTo.content}
                        </span>
                    </div>
                    <button
                        type="button"
                        aria-label="Cancel reply"
                        onClick={onClearReply}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high cursor-pointer shrink-0"
                    >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
                    </button>
                </div>
            )}

            {isRecording ? (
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

                    {showEmojiPicker && (
                        <div className="absolute bottom-full left-2 sm:left-4 mb-2 z-40" onClick={(e) => e.stopPropagation()}>
                            <EmojiPicker onSelect={handleInsertEmoji} />
                        </div>
                    )}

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
                                    onFocusScrollToBottom?.();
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
        </>
    );
});

export default MessageComposer;
