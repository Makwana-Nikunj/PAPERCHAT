import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useVideoCall } from "../context/useVideoCall";
import { useDraggablePosition } from "../hooks/useDraggablePosition";

function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Floating Picture-in-Picture widget shown when a call is ongoing
 * while the user browses chats outside /call/:chatId (FR-76).
 */
export default function CallPiPOverlay() {
    const location = useLocation();
    const navigate = useNavigate();
    const {
        remoteStream,
        callStatus,
        callType,
        callPartner,
        callDuration,
        activeCallChatId,
        isAudioEnabled,
        toggleAudio,
        endCall,
    } = useVideoCall();

    const videoRef = useRef(null);
    const audioRef = useRef(null);
    const { ref: pipRef, isDragging, style: dragStyle, dragProps } = useDraggablePosition({ margin: 10 });

    const isOnCallRoute = location.pathname.startsWith("/call/");
    const shouldRender = callStatus !== "idle" && callStatus !== "ringing" && !isOnCallRoute;

    useEffect(() => {
        if (!shouldRender || !remoteStream) return;
        if (callType === "video" && videoRef.current) {
            videoRef.current.srcObject = remoteStream;
        }
        if (callType === "voice" && audioRef.current) {
            audioRef.current.srcObject = remoteStream;
        }
    }, [shouldRender, remoteStream, callType]);

    if (!shouldRender) return null;

    const partnerName = callPartner?.name || "Active Call";
    const statusText = callStatus === "active" ? formatDuration(callDuration) : callStatus;

    return (
        <div
            ref={pipRef}
            style={dragStyle}
            {...dragProps}
            className={`fixed bottom-20 right-4 z-50 w-60 rounded-xl bg-dark-surface-container text-dark-on-surface border shadow-2xl overflow-hidden flex flex-col ${
                isDragging ? "border-whatsapp-bright scale-[1.03] shadow-2xl" : "border-white/15"
            }`}
        >
            {callType === "voice" && <audio ref={audioRef} autoPlay playsInline />}

            {callType === "video" && remoteStream ? (
                <div className="relative h-32 bg-black">
                    <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/60 text-white font-mono text-[11px]">
                        {statusText}
                    </span>
                </div>
            ) : (
                <div className="p-3 flex items-center gap-2.5 bg-light-primary-container text-light-on-primary">
                    <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                        {callType === "voice" ? "call" : "videocam"}
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="font-title text-title-md truncate">{partnerName}</div>
                        <div className="font-mono text-label-sm opacity-85">{statusText}</div>
                    </div>
                </div>
            )}

            <div className="p-2 flex items-center justify-between gap-1 bg-dark-surface-container-high">
                <span className="font-label text-label-sm truncate px-1 text-white/90">
                    {partnerName}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                    <button
                        type="button"
                        onClick={toggleAudio}
                        aria-label={isAudioEnabled ? "Mute" : "Unmute"}
                        className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
                            isAudioEnabled ? "bg-white/10 text-white" : "bg-light-error text-white"
                        }`}
                    >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            {isAudioEnabled ? "mic" : "mic_off"}
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            navigate(`/call/${activeCallChatId || location.state?.pipChatId || "active"}`, {
                                state: {
                                    partnerName: callPartner?.name,
                                    partnerAvatar: callPartner?.avatar,
                                    callType,
                                },
                            })
                        }
                        aria-label="Return to call"
                        title="Expand call"
                        className="w-8 h-8 rounded-full bg-white/10 text-white flex items-center justify-center cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">open_in_full</span>
                    </button>
                    <button
                        type="button"
                        onClick={endCall}
                        aria-label="End call"
                        className="w-8 h-8 rounded-full bg-light-error text-white flex items-center justify-center cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">call_end</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
