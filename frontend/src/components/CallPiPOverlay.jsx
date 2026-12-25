import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useVideoCall } from "../context/useVideoCall";
import { useDraggablePosition } from "../hooks/useDraggablePosition";

function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function getInitial(name) {
    return name ? name.charAt(0).toUpperCase() : "?";
}

/**
 * Floating Picture-in-Picture mini-screen shown when a call is active
 * while browsing chats outside /call/:chatId (FR-76).
 * Renders both users (remote + local mini self-view) and drags freely across the chat screen.
 */
export default function CallPiPOverlay() {
    const location = useLocation();
    const navigate = useNavigate();
    const { user } = useAuth();
    const {
        localStream,
        remoteStream,
        callStatus,
        callType,
        callPartner,
        callDuration,
        connectionQuality,
        activeCallChatId,
        isAudioEnabled,
        isVideoEnabled,
        facingMode,
        toggleAudio,
        toggleVideo,
        switchCamera,
        endCall,
    } = useVideoCall();

    const remoteVideoRef = useRef(null);
    const localVideoRef = useRef(null);
    const audioRef = useRef(null);
    const { ref: pipRef, isDragging, style: dragStyle, resetPosition, dragProps } = useDraggablePosition({ margin: 10 });

    const isOnCallRoute = location.pathname.startsWith("/call/");
    const shouldRender = callStatus !== "idle" && callStatus !== "ringing" && !isOnCallRoute;
    const isVideoCall = callType === "video";
    const targetChatId = activeCallChatId || location.state?.pipChatId || "active";

    useEffect(() => {
        if (callStatus === "idle") {
            resetPosition();
        }
    }, [callStatus, resetPosition]);

    useEffect(() => {
        if (!shouldRender) return;

        if (isVideoCall && remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = remoteStream || null;
            if (remoteStream) {
                remoteVideoRef.current.play?.().catch(() => {});
            }
        }

        if (isVideoCall && localVideoRef.current) {
            localVideoRef.current.srcObject = localStream || null;
            if (localStream) {
                localVideoRef.current.play?.().catch(() => {});
            }
        }

        if (!isVideoCall && audioRef.current) {
            audioRef.current.srcObject = remoteStream || null;
            if (remoteStream) {
                audioRef.current.play?.().catch(() => {});
            }
        }
    }, [shouldRender, isVideoCall, remoteStream, localStream, callStatus]);

    if (!shouldRender) return null;

    const partnerName = callPartner?.name || "Active Call";
    const partnerAvatar = callPartner?.avatar;
    const myName = user?.display_name || user?.username || "You";
    const myAvatar = user?.avatar;

    const statusText =
        callStatus === "active"
            ? formatDuration(callDuration)
            : callStatus === "calling"
              ? "Calling..."
              : callStatus === "connecting"
                ? "Connecting..."
                : callStatus === "reconnecting"
                  ? "Reconnecting..."
                  : callStatus;

    const qualityDotClass =
        connectionQuality?.level >= 3
            ? "bg-whatsapp-bright"
            : connectionQuality?.level === 2
              ? "bg-amber-400"
              : "bg-red-400";

    const expandToFullCall = () => {
        navigate(`/call/${targetChatId}`, {
            state: {
                partnerName: callPartner?.name,
                partnerAvatar: callPartner?.avatar,
                callType,
            },
        });
    };

    if (!isVideoCall) {
        return (
            <div
                ref={pipRef}
                style={dragStyle}
                {...dragProps}
                title="Drag to move"
                className={`fixed bottom-20 right-3 sm:right-5 z-50 w-64 rounded-2xl bg-dark-surface-container text-dark-on-surface border shadow-2xl overflow-hidden flex flex-col ${
                    isDragging ? "border-whatsapp-bright scale-[1.03]" : "border-white/15"
                }`}
            >
                <audio ref={audioRef} autoPlay playsInline />

                <div className="px-3 py-2.5 flex items-center gap-2.5 bg-light-primary-container text-light-on-primary">
                    {/* Dual overlapping avatars for both users */}
                    <div className="flex items-center -space-x-2 shrink-0">
                        <div className="w-9 h-9 rounded-full overflow-hidden bg-white/20 ring-2 ring-light-primary-container flex items-center justify-center">
                            {partnerAvatar ? (
                                <img src={partnerAvatar} alt={partnerName} className="w-full h-full object-cover" />
                            ) : (
                                <span className="font-title text-title-md">{getInitial(partnerName)}</span>
                            )}
                        </div>
                        <div className="w-7 h-7 rounded-full overflow-hidden bg-black/30 ring-2 ring-light-primary-container flex items-center justify-center text-xs">
                            {myAvatar ? (
                                <img src={myAvatar} alt={myName} className="w-full h-full object-cover" />
                            ) : (
                                <span className="font-title text-label-sm">{getInitial(myName)}</span>
                            )}
                        </div>
                    </div>

                    <div className="min-w-0 flex-1" onClick={expandToFullCall}>
                        <div className="font-title text-title-md truncate">{partnerName}</div>
                        <div className="font-mono text-label-sm opacity-85 flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${qualityDotClass}`} aria-hidden="true" />
                            <span>{statusText}</span>
                        </div>
                    </div>
                </div>

                <div className="p-2 flex items-center justify-between gap-1 bg-dark-surface-container-high">
                    <span className="font-label text-label-sm truncate px-1 text-white/80">
                        Drag to move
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
                            onClick={expandToFullCall}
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

    return (
        <div
            ref={pipRef}
            style={dragStyle}
            {...dragProps}
            title="Drag to move anywhere on chat screen"
            className={`fixed bottom-20 right-3 sm:right-5 z-50 w-44 sm:w-52 rounded-2xl bg-[#0b1715] text-white border shadow-2xl overflow-hidden flex flex-col ${
                isDragging ? "border-whatsapp-bright scale-[1.03]" : "border-white/20"
            }`}
        >
            {/* Mini Mirror of Full-Screen Video Call (Both Remote & Local Users) */}
            <div className="relative h-56 sm:h-64 bg-gradient-to-b from-[#132924] to-[#081210] overflow-hidden">
                {/* Primary Layer: Remote User */}
                {remoteStream ? (
                    <video
                        ref={remoteVideoRef}
                        autoPlay
                        playsInline
                        className="w-full h-full object-cover"
                    />
                ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 px-3 text-center">
                        <div className="w-14 h-14 rounded-full overflow-hidden bg-light-primary-container text-white flex items-center justify-center ring-2 ring-whatsapp-bright/60 shadow-md">
                            {partnerAvatar ? (
                                <img src={partnerAvatar} alt={partnerName} className="w-full h-full object-cover" />
                            ) : (
                                <span className="font-title text-title-lg">{getInitial(partnerName)}</span>
                            )}
                        </div>
                        <span className="font-title text-title-md text-white truncate max-w-full">{partnerName}</span>
                        <span className="font-mono text-[11px] text-white/75">{statusText}</span>
                    </div>
                )}

                {/* Top Overlay: Partner Name, Live Duration & Expand Button */}
                <div className="absolute top-0 inset-x-0 px-2 py-1.5 bg-gradient-to-b from-black/75 via-black/35 to-transparent flex items-center justify-between gap-1">
                    <div className="min-w-0 flex items-center gap-1.5 px-1.5 py-0.5 rounded-full bg-black/45 backdrop-blur-xs">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${qualityDotClass}`} aria-hidden="true" />
                        <span className="font-label text-[11px] text-white truncate max-w-[78px]">{partnerName}</span>
                        <span className="font-mono text-[10px] text-white/85 shrink-0">{statusText}</span>
                    </div>
                    <button
                        type="button"
                        onClick={expandToFullCall}
                        aria-label="Expand video call"
                        title="Expand to full screen"
                        className="w-7 h-7 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">open_in_full</span>
                    </button>
                </div>

                {/* Inner Corner PiP: Local User ("You") */}
                <div className="absolute bottom-11 right-2 w-14 h-20 sm:w-16 sm:h-22 rounded-lg overflow-hidden border border-white/35 shadow-lg bg-black/85 pointer-events-none">
                    {localStream ? (
                        <>
                            <video
                                ref={localVideoRef}
                                autoPlay
                                playsInline
                                muted
                                style={{ transform: facingMode === "user" ? "scaleX(-1)" : "none" }}
                                className="w-full h-full object-cover"
                            />
                            {!isVideoEnabled && (
                                <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-0.5">
                                    <span className="material-symbols-outlined text-[18px] text-white/85" aria-hidden="true">
                                        videocam_off
                                    </span>
                                </div>
                            )}
                        </>
                    ) : (
                        <div className="w-full h-full flex items-center justify-center bg-dark-surface-container-high text-white/85">
                            {myAvatar ? (
                                <img src={myAvatar} alt={myName} className="w-full h-full object-cover" />
                            ) : (
                                <span className="font-label text-label-sm">{getInitial(myName)}</span>
                            )}
                        </div>
                    )}
                </div>

                {/* Bottom Overlay Controls */}
                <div className="absolute bottom-0 inset-x-0 px-2 py-1.5 bg-gradient-to-t from-black/85 via-black/55 to-transparent flex items-center justify-center gap-1.5">
                    <button
                        type="button"
                        onClick={toggleAudio}
                        aria-label={isAudioEnabled ? "Mute microphone" : "Unmute microphone"}
                        className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                            isAudioEnabled ? "bg-white/15 hover:bg-white/25 text-white" : "bg-light-error text-white"
                        }`}
                    >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                            {isAudioEnabled ? "mic" : "mic_off"}
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={toggleVideo}
                        aria-label={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
                        className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                            isVideoEnabled ? "bg-white/15 hover:bg-white/25 text-white" : "bg-light-error text-white"
                        }`}
                    >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                            {isVideoEnabled ? "videocam" : "videocam_off"}
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={switchCamera}
                        aria-label="Switch camera"
                        title="Switch front/rear camera"
                        className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition-colors"
                    >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                            flip_camera_ios
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={endCall}
                        aria-label="End call"
                        className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-light-error hover:opacity-90 text-white flex items-center justify-center cursor-pointer transition-opacity"
                    >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">call_end</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
