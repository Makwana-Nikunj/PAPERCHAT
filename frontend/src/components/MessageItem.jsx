import { memo, useMemo } from "react";
import LinkifiedText from "./LinkifiedText";
import { MessageAttachments } from "./MediaAttachments";
import { formatTime, SWIPE_REPLY_THRESHOLD } from "../utils/messageFormat";

const EMPTY_OBJ = {};
const EMPTY_ARR = [];

const MessageStatusTicks = memo(function MessageStatusTicks({ status, isDelivered, isRead }) {
    if (status === "pending") {
        return (
            <span className="material-symbols-outlined text-[13px] text-light-on-surface-variant/75" title="Waiting for network" aria-label="Waiting for network">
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
            <span className="material-symbols-outlined text-[15px] text-light-on-surface-variant/70" title="Delivered" aria-label="Delivered">
                done_all
            </span>
        );
    }
    return (
        <span className="material-symbols-outlined text-[14px] text-light-on-surface-variant/70" title="Sent" aria-label="Sent">
            check
        </span>
    );
});

const MessageItem = memo(function MessageItem({
    msg,
    userId,
    isOwn,
    showDatePill,
    dateLabel,
    selectionMode,
    isSelected,
    isHighlighted,
    isEditing,
    editContent,
    swipeOffset,
    downloadProgressMap,
    setMessageRef,
    onPointerDown,
    onClickCapture,
    onToggleSelect,
    onOpenMenu,
    onJumpToMessage,
    onEditContentChange,
    onEditSubmit,
    onEditCancel,
    onReact,
    onOpenLightbox,
    onDownload,
}) {
    const groupedReactions = useMemo(() => {
        const reactions = msg.reactions;
        if (!reactions || reactions.length === 0) return EMPTY_ARR;
        const map = new Map();
        for (let i = 0; i < reactions.length; i += 1) {
            const r = reactions[i];
            let entry = map.get(r.emoji);
            if (!entry) {
                entry = { emoji: r.emoji, count: 0, byMe: false };
                map.set(r.emoji, entry);
            }
            entry.count += 1;
            if (Number(r.user_id) === Number(userId)) entry.byMe = true;
        }
        return Array.from(map.values());
    }, [msg.reactions, userId]);

    const swipeReady = Math.abs(swipeOffset) >= SWIPE_REPLY_THRESHOLD;
    const swipeProgress = Math.min(1, Math.abs(swipeOffset) / SWIPE_REPLY_THRESHOLD);
    const timeLabel = formatTime(msg.created_at);
    const useInlineMeta = !isEditing && !msg.deleted_for_everyone && Boolean(msg.content);

    const metadataContent = (
        <>
            {msg.is_pinned && !msg.deleted_for_everyone && (
                <span className="material-symbols-outlined text-[12px] text-light-primary" title="Pinned" aria-label="Pinned">
                    push_pin
                </span>
            )}
            {msg.is_edited && !msg.deleted_for_everyone && (
                <span className="text-[10.5px] leading-none text-light-on-surface-variant/75">
                    Edited
                </span>
            )}
            <span className="text-[10.5px] leading-none text-light-on-surface-variant/80 tabular-nums">
                {timeLabel}
            </span>
            {isOwn && !msg.deleted_for_everyone && (
                <MessageStatusTicks
                    status={msg.status}
                    isDelivered={msg.is_delivered}
                    isRead={msg.is_read}
                />
            )}
        </>
    );

    return (
        <div className="flex flex-col">
            {showDatePill && (
                <div className="flex justify-center my-2">
                    <span className="font-label text-[11px] px-2.5 py-0.5 rounded-md bg-light-surface-container-lowest/90 text-light-on-surface-variant shadow-xs uppercase tracking-wide">
                        {dateLabel}
                    </span>
                </div>
            )}

            <div
                ref={(el) => setMessageRef(msg.id, el)}
                onPointerDown={(e) => onPointerDown(e, msg)}
                onClickCapture={onClickCapture}
                onClick={() => {
                    if (selectionMode) onToggleSelect(msg.id);
                }}
                style={{ touchAction: "pan-y" }}
                className={`relative group flex items-center gap-gutter-sm rounded-lg transition-colors px-1 py-[1px] ${
                    selectionMode ? "cursor-pointer" : ""
                } ${isSelected ? "bg-accent-soft/60" : ""} ${
                    isHighlighted ? "ring-2 ring-light-primary bg-accent-soft/50" : ""
                }`}
            >
                {swipeOffset !== 0 && (
                    <div
                        aria-hidden="true"
                        style={{
                            opacity: swipeProgress,
                            transform: `translateY(-50%) scale(${0.75 + swipeProgress * 0.25})`,
                        }}
                        className={`pointer-events-none absolute top-1/2 z-0 w-8 h-8 rounded-full flex items-center justify-center shadow-sm transition-colors ${
                            swipeOffset > 0 ? "left-2" : "right-2"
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
                        onChange={() => onToggleSelect(msg.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label="Select message"
                        className="w-4 h-4 rounded accent-light-primary shrink-0 cursor-pointer"
                    />
                )}

                <div
                    style={{
                        transform: swipeOffset ? `translateX(${swipeOffset}px)` : undefined,
                        transition: swipeOffset ? "none" : "transform 180ms ease-out",
                    }}
                    className={`relative z-[1] flex flex-col flex-1 ${
                        isOwn ? "items-end" : "items-start"
                    } min-w-0`}
                >
                    <div className={`flex items-center gap-1 max-w-[85%] md:max-w-[65%] ${isOwn ? "flex-row-reverse" : "flex-row"}`}>
                        <div
                            onContextMenu={(e) => onOpenMenu(e, msg)}
                            className={`px-2.5 py-[5px] rounded-[8px] shadow-xs flex flex-col gap-1 min-w-0 max-w-full ${
                                isOwn
                                    ? "rounded-tr-[2px] bg-whatsapp-mint text-on-whatsapp-mint"
                                    : "rounded-tl-[2px] bg-light-surface-container-lowest text-light-on-surface"
                            }`}
                        >
                            {msg.is_forwarded && !msg.deleted_for_everyone && (
                                <div className="flex items-center gap-1 text-light-on-surface-variant italic font-label text-[11px] leading-tight">
                                    <span className="material-symbols-outlined text-[12px]" aria-hidden="true">forward</span>
                                    <span>Forwarded</span>
                                </div>
                            )}

                            {msg.reply_to && !msg.deleted_for_everyone && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onJumpToMessage(msg.reply_to.id);
                                    }}
                                    className="text-left px-2 py-1 rounded bg-black/5 border-l-3 border-light-primary flex flex-col gap-0.5 cursor-pointer hover:bg-black/10 transition-colors"
                                >
                                    <span className="font-label text-[11px] leading-tight text-light-primary truncate">
                                        {Number(msg.reply_to.sender_id) === Number(userId) ? "You" : msg.reply_to.sender_name}
                                    </span>
                                    <span className="font-body text-[12.5px] leading-snug text-light-on-surface-variant truncate max-w-full">
                                        {msg.reply_to.content}
                                    </span>
                                </button>
                            )}

                            {isEditing ? (
                                <form onSubmit={onEditSubmit} className="flex flex-wrap items-center gap-gutter-xs">
                                    <input
                                        className="min-w-0 flex-1 w-full max-w-[200px] px-2 py-1 rounded bg-light-surface-container-lowest text-light-on-surface border border-light-primary focus:outline-none font-body text-[14px]"
                                        value={editContent}
                                        onChange={(e) => onEditContentChange(e.target.value)}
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
                                        onClick={onEditCancel}
                                        className="px-2 py-1 rounded-full bg-light-surface-container text-light-on-surface-variant font-label text-label-sm cursor-pointer"
                                    >
                                        Cancel
                                    </button>
                                </form>
                            ) : msg.deleted_for_everyone ? (
                                <div className="flex items-center gap-1.5 text-light-on-surface-variant italic font-body text-[13.5px] leading-[18px]">
                                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">block</span>
                                    <span>{isOwn ? "You deleted this message" : "This message was deleted"}</span>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-1">
                                    {msg.attachments?.length > 0 && (
                                        <MessageAttachments
                                            attachments={msg.attachments}
                                            isOwn={isOwn}
                                            onOpenLightbox={onOpenLightbox}
                                            downloadProgressMap={downloadProgressMap || EMPTY_OBJ}
                                            onDownload={onDownload}
                                        />
                                    )}
                                    {msg.content && (
                                        <p className="font-body text-[14px] leading-[19px] break-words whitespace-pre-wrap flow-root">
                                            <LinkifiedText text={msg.content} disabled={selectionMode} />
                                            <span className="float-right inline-flex items-center gap-[3px] ml-2 mt-[5px] -mb-[1px] select-none whitespace-nowrap">
                                                {metadataContent}
                                            </span>
                                        </p>
                                    )}
                                </div>
                            )}

                            {!useInlineMeta && (
                                <div className="flex items-center justify-end gap-[3px] self-end -mt-0.5">
                                    {metadataContent}
                                </div>
                            )}
                        </div>

                        {!selectionMode && !msg.pending && (
                            <button
                                type="button"
                                aria-label="Message actions"
                                onClick={(e) => onOpenMenu(e, msg)}
                                className="hidden md:inline-flex opacity-0 group-hover:opacity-100 focus:opacity-100 items-center justify-center w-7 h-7 rounded-full bg-light-surface-container-lowest/80 text-light-on-surface-variant hover:bg-light-surface-container-lowest shadow-sm transition-opacity cursor-pointer shrink-0"
                            >
                                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">more_horiz</span>
                            </button>
                        )}
                    </div>

                    {groupedReactions.length > 0 && !msg.deleted_for_everyone && (
                        <div className={`flex flex-wrap gap-1 mt-0.5 ${isOwn ? "justify-end" : "justify-start"}`}>
                            {groupedReactions.map((r) => (
                                <button
                                    key={r.emoji}
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onReact(msg.id, r.emoji);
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
});

export default MessageItem;
