import { useState, useEffect, useRef } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useChat } from "../context/ChatContext";
import { useVideoCall } from "../context/useVideoCall";

export default function ChatPage() {
    const navigate = useNavigate();
    const { chatId } = useParams();
    const location = useLocation();
    const { user } = useAuth();
    const { chats, messages, loadingMessages, sendMessage, editMessage, deleteMessage, loadMessages, isUserOnline } = useChat();
    const { incomingCall, setIncomingCall, startCall, acceptCall, rejectCall, callStatus } = useVideoCall();

    const [input, setInput] = useState("");
    const [editingId, setEditingId] = useState(null);
    const [editContent, setEditContent] = useState("");
    const [contextMenu, setContextMenu] = useState(null);
    const messagesEndRef = useRef(null);
    const inputRef = useRef(null);

    const chat = chats.find((c) => c.id === parseInt(chatId)) || location.state?.chat;
    const partnerName = chat?.partner_name || "Friend";
    const partnerAvatar = chat?.partner_avatar;
    const partnerOnline = isUserOnline(chat?.partner_id);

    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    useEffect(() => {
        if (chatId) loadMessages(parseInt(chatId));
    }, [chatId]);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages]);

    useEffect(() => {
        const handleClick = () => setContextMenu(null);
        window.addEventListener("click", handleClick);
        return () => window.removeEventListener("click", handleClick);
    }, []);

    useEffect(() => {
        if (incomingCall && !incomingCall.callerName) {
            const incomingChat = chats.find((c) => String(c.id) === String(incomingCall.chatId));
            if (incomingChat) {
                setIncomingCall((prev) =>
                    prev ? { ...prev, callerName: incomingChat.partner_name, callerAvatar: incomingChat.partner_avatar } : prev
                );
            }
        }
    }, [incomingCall, chats, setIncomingCall]);

    const handleSend = (e) => {
        e.preventDefault();
        if (!input.trim()) return;
        sendMessage(parseInt(chatId), input);
        setInput("");
        inputRef.current?.focus();
    };

    const handleContextMenu = (e, msg) => {
        if (msg.sender_id !== user?.id) return;
        e.preventDefault();
        setContextMenu({ x: e.clientX, y: e.clientY, messageId: msg.id, content: msg.content });
    };

    const handleEdit = () => {
        if (!contextMenu) return;
        setEditingId(contextMenu.messageId);
        setEditContent(contextMenu.content);
        setContextMenu(null);
    };

    const handleEditSubmit = (e) => {
        e.preventDefault();
        if (!editContent.trim()) return;
        editMessage(editingId, editContent);
        setEditingId(null);
        setEditContent("");
    };

    const handleDelete = () => {
        if (!contextMenu) return;
        deleteMessage(contextMenu.messageId);
        setContextMenu(null);
    };

    const handleStartCall = () => {
        startCall(parseInt(chatId));
        navigate(`/call/${chatId}`, {
            state: { partnerName, partnerAvatar },
        });
    };

    const handleAcceptCall = () => {
        acceptCall();
        navigate(`/call/${incomingCall.chatId}`, {
            state: {
                partnerName: incomingCall.callerName || partnerName,
                partnerAvatar: incomingCall.callerAvatar || partnerAvatar,
            },
        });
    };

    const handleRejectCall = () => {
        rejectCall();
    };

    const parseUTC = (dateStr) => {
        if (!dateStr) return new Date();
        const s = String(dateStr);
        if (!s.endsWith("Z") && !s.includes("+") && !/\d{2}:\d{2}$/.test(s.slice(-6))) {
            return new Date(s + "Z");
        }
        return new Date(s);
    };

    const formatTime = (dateStr) => {
        const date = parseUTC(dateStr);
        return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    };

    return (
        <div className="h-screen w-full bg-whatsapp-sand text-light-on-surface font-body antialiased flex flex-col overflow-hidden">
            {/* Conversation Header */}
            <header className="w-full bg-light-primary-container text-light-on-primary px-gutter-sm md:px-gutter-lg py-gutter-sm flex items-center justify-between gap-gutter-xs shadow-sm shrink-0">
                <div className="flex items-center gap-gutter-xs md:gap-gutter-md min-w-0">
                    <button
                        type="button"
                        aria-label="Back to chats"
                        onClick={() => navigate("/home")}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-full hover:bg-light-on-primary/10 shrink-0 cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>
                    </button>
                    <div className="relative w-9 h-9 md:w-10 md:h-10 rounded-full bg-light-surface-container-lowest text-light-primary flex items-center justify-center shrink-0">
                        <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                            {partnerAvatar ? (
                                <img src={partnerAvatar} alt={partnerName} className="w-full h-full object-cover" />
                            ) : (
                                <span className="font-title text-title-md">{getInitial(partnerName)}</span>
                            )}
                        </div>
                        {partnerOnline && (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-whatsapp-bright ring-2 ring-light-primary-container" aria-hidden="true" />
                        )}
                    </div>
                    <div className="flex flex-col min-w-0 pl-1">
                        <h1 className="font-title text-title-md md:text-title-lg truncate">{partnerName}</h1>
                        <span className={`font-label text-label-sm ${partnerOnline ? "text-light-on-primary-container" : "text-light-on-primary/70"}`}>
                            {partnerOnline ? "online" : "offline"}
                        </span>
                    </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                    <button
                        type="button"
                        aria-label="Video call"
                        onClick={handleStartCall}
                        disabled={callStatus !== "idle"}
                        className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-light-on-primary/10 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">videocam</span>
                    </button>
                </div>
            </header>

            {/* Messages */}
            <main className="flex-1 p-gutter-md md:p-gutter-xl flex flex-col gap-gutter-sm overflow-y-auto">
                <div className="flex justify-center my-gutter-xs">
                    <span className="font-label text-label-sm px-3 py-1 rounded-md bg-light-surface-container-lowest/90 text-light-on-surface-variant shadow-sm uppercase tracking-wide">
                        Today
                    </span>
                </div>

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
                    messages.map((msg) => {
                        const isOwn = msg.sender_id === user?.id;
                        return (
                            <div
                                key={msg.id}
                                className={`flex flex-col ${isOwn ? "items-end self-end" : "items-start self-start"} max-w-[85%] md:max-w-lg min-w-0`}
                            >
                                <div
                                    onContextMenu={(e) => handleContextMenu(e, msg)}
                                    className={`px-gutter-md py-gutter-sm rounded-lg shadow-sm flex items-end gap-gutter-sm ${
                                        isOwn
                                            ? "rounded-tr-none bg-whatsapp-mint text-on-whatsapp-mint"
                                            : "rounded-tl-none bg-light-surface-container-lowest text-light-on-surface"
                                    }`}
                                >
                                    {editingId === msg.id ? (
                                        <form onSubmit={handleEditSubmit} className="flex items-center gap-gutter-xs">
                                            <input
                                                className="px-2 py-1 rounded bg-light-surface-container-lowest text-light-on-surface border border-light-primary focus:outline-none font-body text-body-md"
                                                value={editContent}
                                                onChange={(e) => setEditContent(e.target.value)}
                                                autoFocus
                                            />
                                            <button type="submit" className="px-2 py-1 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm cursor-pointer">
                                                Save
                                            </button>
                                            <button type="button" onClick={() => setEditingId(null)} className="px-2 py-1 rounded-full bg-light-surface-container text-light-on-surface-variant font-label text-label-sm cursor-pointer">
                                                Cancel
                                            </button>
                                        </form>
                                    ) : (
                                        <p className="font-body text-body-md md:text-body-lg break-words">{msg.content}</p>
                                    )}
                                    <span className="inline-flex items-center gap-1 shrink-0">
                                        <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
                                            {formatTime(msg.created_at)}
                                        </span>
                                        {isOwn && (
                                            <span className="material-symbols-outlined text-[15px] text-read-blue" aria-label="Read">
                                                done_all
                                            </span>
                                        )}
                                    </span>
                                </div>
                            </div>
                        );
                    })
                )}
                <div ref={messagesEndRef} />
            </main>

            {/* Bottom Message Composer */}
            <form onSubmit={handleSend} className="p-gutter-sm flex items-center gap-gutter-xs shrink-0">
                <div className="flex-1 min-w-0 flex items-center gap-1 px-gutter-md py-1 rounded-full bg-light-surface-container-lowest shadow-sm">
                    <label className="flex-1 min-w-0">
                        <span className="sr-only">Message</span>
                        <input
                            ref={inputRef}
                            type="text"
                            placeholder="Message"
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            className="w-full py-1.5 px-1 bg-transparent text-light-on-surface placeholder:text-light-on-surface-variant/70 border-0 focus:ring-0 focus:outline-none font-body text-body-md"
                        />
                    </label>
                </div>
                <button
                    type="submit"
                    aria-label="Send message"
                    className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-light-primary text-light-on-primary shadow-md hover:bg-light-primary-container shrink-0 cursor-pointer"
                >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">send</span>
                </button>
            </form>

            {/* Context Menu */}
            {contextMenu && (
                <div
                    className="fixed z-50 min-w-32 rounded-md bg-light-surface-container-lowest border border-light-outline-variant shadow-lg overflow-hidden py-1"
                    style={{ top: contextMenu.y, left: contextMenu.x }}
                    onClick={(e) => e.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={handleEdit}
                        className="w-full text-left px-gutter-md py-gutter-sm font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">edit</span>
                        <span>Edit</span>
                    </button>
                    <button
                        type="button"
                        onClick={handleDelete}
                        className="w-full text-left px-gutter-md py-gutter-sm font-label text-label-md text-light-error hover:bg-light-error-container/40 flex items-center gap-gutter-sm cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span>
                        <span>Delete</span>
                    </button>
                </div>
            )}

            {/* Incoming call overlay */}
            {incomingCall && (
                <div className="incoming-call-overlay">
                    <div className="incoming-call-card">
                        <div className="incoming-call-label">Incoming Video Call</div>

                        <div className="incoming-call-avatar">
                            {incomingCall.callerAvatar || partnerAvatar ? (
                                <img
                                    src={incomingCall.callerAvatar || partnerAvatar}
                                    alt={incomingCall.callerName || partnerName}
                                />
                            ) : (
                                <span>{getInitial(incomingCall.callerName || partnerName)}</span>
                            )}
                            <div className="pulse-ring" />
                            <div className="pulse-ring pulse-ring-delay" />
                        </div>

                        <div className="incoming-call-name">{incomingCall.callerName || partnerName}</div>
                        <div className="incoming-call-subtitle">wants to video chat with you</div>

                        <div className="incoming-call-actions">
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-reject"
                                onClick={handleRejectCall}
                                aria-label="Decline call"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">call_end</span>
                            </button>
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-accept"
                                onClick={handleAcceptCall}
                                aria-label="Accept call"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">videocam</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
