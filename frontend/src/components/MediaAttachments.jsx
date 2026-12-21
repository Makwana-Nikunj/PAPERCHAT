import { useState, useRef, useEffect } from "react";

function formatDuration(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const total = Math.floor(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
}

function formatBytes(bytes) {
    if (!bytes) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function VoiceAudioPlayer({ attachment, isOwn, downloadProgress, onDownload }) {
    const audioRef = useRef(null);
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(attachment.duration_seconds || 0);

    useEffect(() => {
        setPlaying(false);
        setCurrentTime(0);
        setDuration(attachment.duration_seconds || 0);
    }, [attachment.url, attachment.duration_seconds]);

    const togglePlay = async (e) => {
        e.stopPropagation();
        const audio = audioRef.current;
        if (!audio) return;
        if (playing) {
            audio.pause();
            setPlaying(false);
        } else {
            try {
                await audio.play();
                setPlaying(true);
            } catch (err) {
                console.error("Audio playback failed:", err);
            }
        }
    };

    const handleSeek = (e) => {
        e.stopPropagation();
        const val = Number(e.target.value);
        if (audioRef.current && Number.isFinite(val)) {
            audioRef.current.currentTime = val;
            setCurrentTime(val);
        }
    };

    const isVoice = attachment.media_type === "voice";
    const effectiveDuration = duration > 0 ? duration : 1;

    return (
        <div
            onClick={(e) => e.stopPropagation()}
            className={`flex items-center gap-2.5 p-2 rounded-lg min-w-[230px] sm:min-w-[260px] ${
                isOwn ? "bg-black/5" : "bg-light-surface-container-low"
            }`}
        >
            <audio
                ref={audioRef}
                src={attachment.url}
                preload="metadata"
                onLoadedMetadata={(e) => {
                    const d = e.currentTarget.duration;
                    if (Number.isFinite(d) && d > 0) setDuration(d);
                }}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onEnded={() => {
                    setPlaying(false);
                    setCurrentTime(0);
                }}
            />

            <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? "Pause" : "Play"}
                className="w-9 h-9 rounded-full bg-light-primary text-light-on-primary flex items-center justify-center shrink-0 hover:bg-light-primary-container transition-colors cursor-pointer shadow-xs"
            >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    {playing ? "pause" : "play_arrow"}
                </span>
            </button>

            <div className="flex-1 min-w-0 flex flex-col gap-1">
                {!isVoice && attachment.file_name && (
                    <span className="font-label text-label-sm text-light-on-surface truncate">
                        {attachment.file_name}
                    </span>
                )}
                <input
                    type="range"
                    min={0}
                    max={effectiveDuration}
                    step={0.1}
                    value={Math.min(currentTime, effectiveDuration)}
                    onChange={handleSeek}
                    aria-label="Audio progress"
                    className="w-full h-1.5 accent-light-primary cursor-pointer"
                />
                <div className="flex items-center justify-between text-[11px] font-mono text-light-on-surface-variant">
                    <span>
                        {formatDuration(playing || currentTime > 0 ? currentTime : duration)}
                        {duration > 0 && playing ? ` / ${formatDuration(duration)}` : ""}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                        <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                            {isVoice ? "mic" : "music_note"}
                        </span>
                        <span>{isVoice ? "Voice" : formatBytes(attachment.file_size)}</span>
                    </span>
                </div>
            </div>

            <button
                type="button"
                onClick={(e) => {
                    e.stopPropagation();
                    onDownload(attachment);
                }}
                aria-label="Download audio"
                title={downloadProgress !== undefined ? `Downloading ${downloadProgress}%` : "Download"}
                className="inline-flex items-center justify-center w-8 h-8 rounded-full text-light-on-surface-variant hover:bg-black/10 transition-colors shrink-0 cursor-pointer"
            >
                {downloadProgress !== undefined && downloadProgress < 100 ? (
                    <span className="font-mono text-[10px] font-semibold text-light-primary">
                        {downloadProgress}%
                    </span>
                ) : (
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">download</span>
                )}
            </button>
        </div>
    );
}

export function MessageAttachments({
    attachments = [],
    isOwn,
    onOpenLightbox,
    downloadProgressMap = {},
    onDownload,
}) {
    if (!attachments || attachments.length === 0) return null;

    const visualAttachments = attachments.filter(
        (a) => a.media_type === "image" || a.media_type === "video"
    );
    const audioAttachments = attachments.filter(
        (a) => a.media_type === "audio" || a.media_type === "voice"
    );
    const otherAttachments = attachments.filter(
        (a) => !["image", "video", "audio", "voice"].includes(a.media_type)
    );

    return (
        <div className="flex flex-col gap-1.5">
            {visualAttachments.length > 0 && (
                <div
                    className={`grid gap-1.5 ${
                        visualAttachments.length > 1 ? "grid-cols-2" : "grid-cols-1"
                    }`}
                >
                    {visualAttachments.map((att) => {
                        const dlPct = downloadProgressMap[att.id];
                        if (att.media_type === "image") {
                            return (
                                <div
                                    key={att.id}
                                    className="relative group/media rounded-md overflow-hidden bg-black/10 max-w-[260px]"
                                >
                                    <img
                                        src={att.url}
                                        alt={att.file_name || "Shared image"}
                                        loading="lazy"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onOpenLightbox?.(att);
                                        }}
                                        className="w-full max-h-64 object-cover cursor-pointer hover:opacity-95 transition-opacity"
                                    />
                                    <button
                                        type="button"
                                        aria-label="Download image"
                                        title="Download"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onDownload(att);
                                        }}
                                        className="absolute bottom-1.5 right-1.5 inline-flex items-center justify-center min-w-7 h-7 px-1.5 rounded-full bg-black/60 text-white hover:bg-black/80 transition-opacity cursor-pointer"
                                    >
                                        {dlPct !== undefined && dlPct < 100 ? (
                                            <span className="font-mono text-[10px]">{dlPct}%</span>
                                        ) : (
                                            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">download</span>
                                        )}
                                    </button>
                                </div>
                            );
                        }

                        return (
                            <div
                                key={att.id}
                                onClick={(e) => e.stopPropagation()}
                                className="relative rounded-md overflow-hidden bg-black max-w-[280px]"
                            >
                                <video
                                    src={att.url}
                                    controls
                                    playsInline
                                    preload="metadata"
                                    className="w-full max-h-64"
                                />
                                <button
                                    type="button"
                                    aria-label="Download video"
                                    title="Download"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onDownload(att);
                                    }}
                                    className="absolute top-1.5 right-1.5 inline-flex items-center justify-center min-w-7 h-7 px-1.5 rounded-full bg-black/65 text-white hover:bg-black/85 cursor-pointer"
                                >
                                    {dlPct !== undefined && dlPct < 100 ? (
                                        <span className="font-mono text-[10px]">{dlPct}%</span>
                                    ) : (
                                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">download</span>
                                    )}
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}

            {audioAttachments.map((att) => (
                <VoiceAudioPlayer
                    key={att.id}
                    attachment={att}
                    isOwn={isOwn}
                    downloadProgress={downloadProgressMap[att.id]}
                    onDownload={onDownload}
                />
            ))}

            {otherAttachments.map((att) => {
                const dlPct = downloadProgressMap[att.id];
                return (
                    <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 p-2 rounded-md bg-black/5 min-w-[200px]"
                    >
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="material-symbols-outlined text-[20px] text-light-primary shrink-0" aria-hidden="true">
                                description
                            </span>
                            <div className="min-w-0">
                                <p className="font-label text-label-sm truncate">{att.file_name || "File"}</p>
                                {att.file_size && (
                                    <p className="font-mono text-[11px] text-light-on-surface-variant">
                                        {formatBytes(att.file_size)}
                                    </p>
                                )}
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onDownload(att);
                            }}
                            aria-label="Download file"
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full hover:bg-black/10 cursor-pointer shrink-0"
                        >
                            {dlPct !== undefined && dlPct < 100 ? (
                                <span className="font-mono text-[10px] text-light-primary">{dlPct}%</span>
                            ) : (
                                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">download</span>
                            )}
                        </button>
                    </div>
                );
            })}
        </div>
    );
}

export function MediaLightbox({ item, onClose, onDownload, downloadProgress }) {
    if (!item) return null;

    return (
        <div
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex flex-col"
            onClick={onClose}
        >
            <div className="px-gutter-lg py-gutter-md flex items-center justify-between text-white">
                <span className="font-title text-title-md truncate max-w-md">
                    {item.file_name || "Media preview"}
                </span>
                <div className="flex items-center gap-gutter-sm">
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onDownload(item);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 font-label text-label-md cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">download</span>
                        <span>
                            {downloadProgress !== undefined && downloadProgress < 100
                                ? `Downloading ${downloadProgress}%`
                                : "Download"}
                        </span>
                    </button>
                    <button
                        type="button"
                        aria-label="Close preview"
                        onClick={onClose}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
                    </button>
                </div>
            </div>

            <div className="flex-1 flex items-center justify-center p-gutter-lg overflow-hidden">
                <img
                    src={item.url}
                    alt={item.file_name || "Media preview"}
                    onClick={(e) => e.stopPropagation()}
                    className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
                />
            </div>
        </div>
    );
}
