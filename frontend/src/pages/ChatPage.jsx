import { useEffect } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { useChat } from "../context/ChatContext";
import { useVideoCall } from "../context/useVideoCall";
import ChatThread from "../components/ChatThread";

export default function ChatPage() {
    const navigate = useNavigate();
    const { chatId } = useParams();
    const location = useLocation();
    const { chats, loadMessages, markChatRead } = useChat();
    const { incomingCall, setIncomingCall, startCall, acceptCall, rejectCall, callStatus } = useVideoCall();

    const chat = chats.find((c) => c.id === parseInt(chatId)) || location.state?.chat || {
        id: parseInt(chatId),
        partner_name: "Friend",
    };
    const partnerName = chat?.partner_name || "Friend";
    const partnerAvatar = chat?.partner_avatar;

    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    useEffect(() => {
        if (chatId) {
            const id = parseInt(chatId);
            loadMessages(id).then(() => markChatRead(id));
        }
    }, [chatId, loadMessages, markChatRead]);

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

    const handleStartCall = (type = "video") => {
        startCall(parseInt(chatId), type, { name: partnerName, avatar: partnerAvatar });
        navigate(`/call/${chatId}`, {
            state: { partnerName, partnerAvatar, callType: type },
        });
    };

    const handleAcceptCall = () => {
        acceptCall();
        navigate(`/call/${incomingCall.chatId}`, {
            state: {
                partnerName: incomingCall.callerName || partnerName,
                partnerAvatar: incomingCall.callerAvatar || partnerAvatar,
                callType: incomingCall.callType || "video",
            },
        });
    };

    return (
        <div className="h-screen w-full flex flex-col bg-whatsapp-sand text-light-on-surface font-body antialiased overflow-hidden">
            <ChatThread
                chat={chat}
                onBack={() => navigate("/home")}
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
                            wants to {incomingCall.callType === "voice" ? "voice" : "video"} chat with you
                        </div>

                        <div className="incoming-call-actions">
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-reject"
                                onClick={rejectCall}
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
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                                    {incomingCall.callType === "voice" ? "call" : "videocam"}
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
