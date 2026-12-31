import { useEffect, useMemo } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { useChat } from "../context/ChatContext";
import { useVideoCall } from "../context/useVideoCall";
import { useEnsureHomeBackEntry, navigateBackOrHome } from "../hooks/useMobileBack";
import ChatThread from "../components/ChatThread";

export default function ChatPage() {
    const navigate = useNavigate();
    useEnsureHomeBackEntry();
    const { chatId } = useParams();
    const location = useLocation();
    const { chats, switchChat } = useChat();
    const {
        incomingCall,
        setIncomingCall,
        startCall,
        acceptCall,
        rejectCall,
        callStatus,
        callError,
        setCallError,
        acceptingCall,
    } = useVideoCall();

    const parsedChatId = Number(chatId);
    const matchedChat = useMemo(
        () => chats.find((c) => Number(c.id) === parsedChatId) || null,
        [chats, parsedChatId]
    );
    const chat = matchedChat || location.state?.chat || {
        id: parsedChatId,
        partner_name: "Friend",
    };
    const partnerName = chat?.partner_name || "Friend";
    const partnerAvatar = chat?.partner_avatar;

    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    // Use switchChat so activeChat, activeChatRef, join_chat, real-time messages, and read receipts all work on /chat/:chatId
    useEffect(() => {
        if (!Number.isInteger(parsedChatId) || parsedChatId <= 0) return;
        const target = matchedChat || location.state?.chat || {
            id: parsedChatId,
            partner_name: "Friend",
        };
        switchChat(target);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [parsedChatId, switchChat]);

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

    useEffect(() => {
        if (!callError) return;
        const timer = setTimeout(() => setCallError(null), 5000);
        return () => clearTimeout(timer);
    }, [callError, setCallError]);

    const handleStartCall = async (type = "video") => {
        const ok = await startCall(parseInt(chatId), type, { name: partnerName, avatar: partnerAvatar });
        if (ok) {
            navigate(`/call/${chatId}`, {
                state: { partnerName, partnerAvatar, callType: type },
            });
        }
    };

    const handleAcceptCall = async () => {
        if (!incomingCall) return;
        const cId = incomingCall.chatId;
        const callerName = incomingCall.callerName || partnerName;
        const callerAvatar = incomingCall.callerAvatar || partnerAvatar;
        const callType = incomingCall.callType || "video";
        const ok = await acceptCall();
        if (ok) {
            navigate(`/call/${cId}`, {
                state: {
                    partnerName: callerName,
                    partnerAvatar: callerAvatar,
                    callType,
                },
            });
        }
    };

    return (
        <div className="app-viewport-shell w-full flex flex-col bg-whatsapp-sand text-light-on-surface font-body antialiased overflow-hidden">
            <ChatThread
                chat={chat}
                onBack={() => navigateBackOrHome(navigate)}
                showBackAlways
                onStartCall={handleStartCall}
                callStatus={callStatus}
            />

            {/* Incoming call overlay */}
            {incomingCall && (
                <div className="incoming-call-overlay">
                    <div className="incoming-call-card">
                        <div className="incoming-call-label">
                            Incoming {incomingCall.callType === "voice" ? "Voice" : "Video"} Call
                        </div>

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
                        <div className="incoming-call-subtitle">
                            {acceptingCall
                                ? "Requesting camera & microphone permission..."
                                : `wants to ${incomingCall.callType === "voice" ? "voice" : "video"} chat with you`}
                        </div>

                        <div className="incoming-call-actions">
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-reject"
                                onClick={rejectCall}
                                disabled={acceptingCall}
                                aria-label="Decline call"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">call_end</span>
                            </button>
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-accept"
                                onClick={handleAcceptCall}
                                disabled={acceptingCall}
                                aria-label="Accept call"
                            >
                                <span className={`material-symbols-outlined text-[24px] ${acceptingCall ? "animate-spin" : ""}`} aria-hidden="true">
                                    {acceptingCall ? "sync" : incomingCall.callType === "voice" ? "call" : "videocam"}
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Call Error Toast */}
            {callError && (
                <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[210] max-w-sm w-[90%] px-4 py-2.5 rounded-lg bg-light-error-container text-light-on-error-container border border-light-error/30 shadow-lg flex items-center justify-between gap-2">
                    <span className="font-label text-label-md">{callError}</span>
                    <button
                        type="button"
                        onClick={() => setCallError(null)}
                        aria-label="Dismiss error"
                        className="inline-flex items-center justify-center w-6 h-6 rounded-full hover:bg-black/10 shrink-0 cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
                    </button>
                </div>
            )}
        </div>
    );
}
