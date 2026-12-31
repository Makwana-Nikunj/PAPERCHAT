import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { useVideoCall, useVideoCallMetrics } from "../context/useVideoCall";
import { useDraggablePosition } from "../hooks/useDraggablePosition";
import { useEnsureHomeBackEntry } from "../hooks/useMobileBack";
import CallTimer from "../components/CallTimer";

export default function VideoCallPage() {
    const navigate = useNavigate();
    useEnsureHomeBackEntry();
    const location = useLocation();
    const { chatId } = useParams();

    const {
        localStream,
        remoteStream,
        callActive,
        callStatus,
        callType,
        callPartner,
        callStartedAt,
        callError,
        setCallError,
        isVideoEnabled,
        isAudioEnabled,
        facingMode,
        audioOutputDevices,
        selectedAudioOutputId,
        isSpeakerOn,
        activeCallChatId,
        endCall,
        toggleVideo,
        toggleAudio,
        switchCamera,
        toggleSpeakerMode,
        selectAudioOutput,
    } = useVideoCall();
    const { connectionQuality } = useVideoCallMetrics();

    const partnerName = location.state?.partnerName || callPartner?.name || "Friend";
    const partnerAvatar = location.state?.partnerAvatar || callPartner?.avatar;
    const isVoiceCall = (location.state?.callType || callType) === "voice";

    const localVideoRef = useRef(null);
    const remoteVideoRef = useRef(null);
    const remoteAudioRef = useRef(null);
    const [isBrowserPiP, setIsBrowserPiP] = useState(false);
    const [showAudioMenu, setShowAudioMenu] = useState(false);
    const [showControls, setShowControls] = useState(true);
    const {
        ref: localBoxRef,
        isDragging: isLocalDragging,
        style: localDragStyle,
        dragProps: localDragProps,
    } = useDraggablePosition({ margin: 12 });

    // Only allow hiding controls on active video calls; keep visible for voice calls & connecting/reconnecting states
    const canToggleControls = !isVoiceCall && callStatus === "active";
    const controlsVisible = !canToggleControls || showControls;

    const handleScreenTap = () => {
        if (!canToggleControls) return;
        setShowControls((prev) => !prev);
    };

    // Attach local stream
    useEffect(() => {
        if (localVideoRef.current) {
            localVideoRef.current.srcObject = localStream || null;
            if (localStream) {
                localVideoRef.current.play?.().catch(() => {});
            }
        }
    }, [localStream]);

    // Attach remote stream (video or audio)
    useEffect(() => {
        if (remoteVideoRef.current && remoteStream && !isVoiceCall) {
            remoteVideoRef.current.srcObject = remoteStream;
            remoteVideoRef.current.play?.().catch(() => {});
        }
        if (remoteAudioRef.current && remoteStream && isVoiceCall) {
            remoteAudioRef.current.srcObject = remoteStream;
            remoteAudioRef.current.play?.().catch(() => {});
        }
    }, [remoteStream, isVoiceCall]);

    // Apply selected audio output device via setSinkId for voice calls (video calls always use loudspeaker)
    useEffect(() => {
        if (!isVoiceCall) return;
        const mediaEl = remoteAudioRef.current;
        if (mediaEl && selectedAudioOutputId && typeof mediaEl.setSinkId === "function") {
            mediaEl.setSinkId(selectedAudioOutputId).catch((err) => {
                console.warn("setSinkId failed:", err);
            });
        }
    }, [selectedAudioOutputId, isVoiceCall, remoteStream]);

    // Monitor browser Picture-in-Picture state
    useEffect(() => {
        const onEnter = () => setIsBrowserPiP(true);
        const onLeave = () => setIsBrowserPiP(false);
        const videoEl = remoteVideoRef.current;
        videoEl?.addEventListener("enterpictureinpicture", onEnter);
        videoEl?.addEventListener("leavepictureinpicture", onLeave);
        return () => {
            videoEl?.removeEventListener("enterpictureinpicture", onEnter);
            videoEl?.removeEventListener("leavepictureinpicture", onLeave);
        };
    }, [remoteStream]);

    // If call ended (by other side), navigate back
    useEffect(() => {
        if (callStatus === "idle" && !callActive) {
            const timer = setTimeout(() => {
                navigate("/home", { replace: true });
            }, 600);
            return () => clearTimeout(timer);
        }
    }, [callStatus, callActive, navigate]);

    useEffect(() => {
        if (!callError) return;
        const t = setTimeout(() => setCallError(null), 4000);
        return () => clearTimeout(t);
    }, [callError, setCallError]);

    const handleEndCall = () => {
        if (document.pictureInPictureElement) {
            document.exitPictureInPicture().catch(() => {});
        }
        endCall();
        navigate("/home", { replace: true });
    };

    const handleMinimizeToInAppPiP = () => {
        const targetChatId = activeCallChatId || (chatId && chatId !== "active" ? chatId : null);
        navigate(targetChatId ? `/home?chat=${targetChatId}` : "/home", {
            replace: true,
            state: { pipChatId: targetChatId || chatId, partnerName, partnerAvatar },
        });
    };

    const handleToggleBrowserPiP = async () => {
        const videoEl = remoteVideoRef.current;
        if (!videoEl || isVoiceCall) {
            handleMinimizeToInAppPiP();
            return;
        }
        try {
            if (document.pictureInPictureElement) {
                await document.exitPictureInPicture();
            } else if (document.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === "function") {
                await videoEl.requestPictureInPicture();
            } else {
                handleMinimizeToInAppPiP();
            }
        } catch {
            handleMinimizeToInAppPiP();
        }
    };

    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    const statusText =
        callStatus === "calling"
            ? "Calling..."
            : callStatus === "ringing"
              ? "Ringing..."
              : callStatus === "connecting"
                ? "Connecting..."
                : callStatus === "reconnecting"
                  ? "Reconnecting..."
                  : callStatus === "active"
                    ? null
                    : "Ended";

    const renderStatusLabel = () =>
        callStatus === "active" ? <CallTimer startedAt={callStartedAt} /> : statusText;

    const qualityColor =
        connectionQuality.level >= 3
            ? "text-whatsapp-bright"
            : connectionQuality.level === 2
              ? "text-amber-400"
              : "text-red-400";

    return (
        <div className="call-page">
            {/* Hidden audio element for voice calls */}
            {isVoiceCall && <audio ref={remoteAudioRef} autoPlay playsInline />}

            {/* Top Bar: Minimize | Name & Live Timer | Connection Quality */}
            <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute top-0 left-0 right-0 z-20 px-4 pt-4 pb-8 grid grid-cols-[auto_1fr_auto] items-start gap-3 bg-gradient-to-b from-black/60 via-black/25 to-transparent transition-all duration-200 ease-out ${
                    controlsVisible ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-4 pointer-events-none"
                }`}
            >
                <button
                    type="button"
                    onClick={handleMinimizeToInAppPiP}
                    title="Minimize call (Picture-in-Picture)"
                    aria-label="Minimize call"
                    className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-[#181f22]/80 hover:bg-[#181f22] text-white transition-colors cursor-pointer shrink-0"
                >
                    <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                        close_fullscreen
                    </span>
                </button>

                <div className="flex flex-col items-center text-center min-w-0 pt-0.5">
                    <span className="font-headline text-title-lg text-white leading-tight truncate max-w-full drop-shadow-sm">
                        {partnerName}
                    </span>
                    <span className="font-mono text-label-md text-white/90 tabular-nums drop-shadow-sm">
                        {isVoiceCall ? "Voice · " : ""}
                        {renderStatusLabel()}
                    </span>
                </div>

                {/* Right slot: compact connection quality pill (preserves FR-74 without crowding name) */}
                {callStatus === "active" || callStatus === "reconnecting" ? (
                    <div
                        title={`${connectionQuality.label}${connectionQuality.rttMs !== null ? ` · ${connectionQuality.rttMs}ms` : ""}`}
                        className="inline-flex items-center gap-1 px-2.5 h-11 rounded-full bg-[#181f22]/80 text-white shrink-0"
                    >
                        <span className={`material-symbols-outlined text-[18px] ${qualityColor}`} aria-hidden="true">
                            {connectionQuality.level === 1 ? "signal_cellular_1_bar" : "signal_cellular_alt"}
                        </span>
                        {connectionQuality.rttMs !== null && (
                            <span className="font-mono text-[11px] text-white/90 hidden sm:inline">
                                {connectionQuality.rttMs}ms
                            </span>
                        )}
                    </div>
                ) : (
                    <div className="w-11 h-11 shrink-0" aria-hidden="true" />
                )}
            </div>

            {/* Call Error Banner */}
            {callError && (
                <div className="fixed top-20 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-black/75 text-white border border-white/20 font-label text-label-sm shadow-lg max-w-[90vw] truncate">
                    {callError}
                </div>
            )}

            {/* Full-screen Remote Video — tap anywhere to toggle controls */}
            <div
                className="call-remote-container"
                onClick={handleScreenTap}
                role={canToggleControls ? "button" : undefined}
                tabIndex={canToggleControls ? 0 : undefined}
                aria-label={canToggleControls ? (controlsVisible ? "Hide call controls" : "Show call controls") : undefined}
                onKeyDown={(e) => {
                    if (canToggleControls && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        handleScreenTap();
                    }
                }}
            >
                {!isVoiceCall && remoteStream ? (
                    <video
                        ref={remoteVideoRef}
                        className="call-remote-video"
                        autoPlay
                        playsInline
                    />
                ) : (
                    <div className="call-waiting-state">
                        <div className="call-waiting-avatar">
                            {partnerAvatar ? (
                                <img src={partnerAvatar} alt={partnerName} />
                            ) : (
                                <span>{getInitial(partnerName)}</span>
                            )}
                            {callStatus !== "active" && (
                                <>
                                    <div className="pulse-ring" />
                                    <div className="pulse-ring pulse-ring-delay" />
                                </>
                            )}
                        </div>
                        <div className="call-waiting-text">{renderStatusLabel()}</div>
                        <div className="call-waiting-name">{partnerName}</div>
                        {callStatus !== "active" && (
                            <div className="call-waiting-dots">
                                <span className="call-dot" />
                                <span className="call-dot call-dot-2" />
                                <span className="call-dot call-dot-3" />
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Local Video — Draggable Self-View (expands when controls visible, shrinks to corner when hidden) */}
            {!isVoiceCall && (
                <div
                    ref={localBoxRef}
                    style={{
                        ...localDragStyle,
                        zIndex: isLocalDragging ? 30 : 15,
                    }}
                    {...localDragProps}
                    onClick={(e) => {
                        e.stopPropagation();
                        handleScreenTap();
                    }}
                    title="Tap to toggle controls · Drag to move"
                    className={`call-local-container ${!controlsVisible ? "is-compact" : ""} ${
                        !isVideoEnabled ? "video-off" : ""
                    } ${isLocalDragging ? "is-dragging" : ""}`}
                >
                    {localStream ? (
                        <>
                            <video
                                ref={localVideoRef}
                                className="call-local-video"
                                style={{ transform: facingMode === "user" ? "scaleX(-1)" : "none" }}
                                autoPlay
                                playsInline
                                muted
                            />
                            {!isVideoEnabled && (
                                <div className="call-local-off-overlay">
                                    <span className="material-symbols-outlined text-[28px] text-white/80" aria-hidden="true">
                                        videocam_off
                                    </span>
                                </div>
                            )}
                        </>
                    ) : (
                        <div className="call-local-placeholder">
                            <span>You</span>
                        </div>
                    )}

                    {/* Flip Camera overlay button (visible when controls are shown) */}
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            switchCamera();
                        }}
                        title={`Switch camera (${facingMode === "user" ? "Front" : "Rear"})`}
                        aria-label="Switch front and rear camera"
                        className={`absolute top-2.5 right-2.5 inline-flex items-center justify-center w-9 h-9 rounded-full bg-[#181f22]/75 hover:bg-[#181f22] text-white shadow-md transition-opacity duration-200 cursor-pointer ${
                            controlsVisible ? "opacity-100" : "opacity-0 pointer-events-none"
                        }`}
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                            flip_camera_ios
                        </span>
                    </button>
                </div>
            )}

            {/* Bottom Floating Control Pill */}
            <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute bottom-0 left-0 right-0 z-20 px-4 pb-5 pt-6 flex justify-center transition-all duration-200 ease-out ${
                    controlsVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6 pointer-events-none"
                }`}
            >
                <div className="flex items-center justify-center gap-3 px-3.5 py-2.5 rounded-full bg-[#181f22]/90 border border-white/10 shadow-2xl relative">
                    {/* Audio Output Switch — Voice Calls Only */}
                    {isVoiceCall && (
                        <div className="relative">
                            <button
                                type="button"
                                className={`inline-flex items-center justify-center w-12 h-12 rounded-full transition-colors cursor-pointer ${
                                    isSpeakerOn
                                        ? "bg-white text-[#111b21] hover:bg-white/90"
                                        : "bg-white/15 text-white hover:bg-white/25"
                                }`}
                                onClick={() => {
                                    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
                                        toggleSpeakerMode();
                                    } else if (audioOutputDevices.length > 1) {
                                        setShowAudioMenu((prev) => !prev);
                                    } else {
                                        toggleSpeakerMode();
                                    }
                                }}
                                title={isSpeakerOn ? "Speaker On (switch to earpiece)" : "Earpiece Mode (switch to speaker)"}
                                aria-label="Switch audio output"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                                    {isSpeakerOn ? "volume_up" : "hearing"}
                                </span>
                            </button>

                            {showAudioMenu && audioOutputDevices.length > 1 && (
                                <div className="absolute bottom-16 left-0 w-56 rounded-lg bg-dark-surface-container border border-white/15 shadow-xl py-1 z-30">
                                    {audioOutputDevices.map((dev, idx) => (
                                        <button
                                            key={dev.deviceId}
                                            type="button"
                                            onClick={() => {
                                                selectAudioOutput(dev.deviceId);
                                                setShowAudioMenu(false);
                                            }}
                                            className={`w-full text-left px-3 py-2 text-xs font-label flex items-center justify-between cursor-pointer ${
                                                selectedAudioOutputId === dev.deviceId
                                                    ? "text-whatsapp-bright bg-white/10"
                                                    : "text-white/90 hover:bg-white/5"
                                            }`}
                                        >
                                            <span className="truncate">{dev.label || `Audio Output ${idx + 1}`}</span>
                                            {selectedAudioOutputId === dev.deviceId && (
                                                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">check</span>
                                            )}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* Video-only: Browser PiP toggle */}
                    {!isVoiceCall && (
                        <button
                            type="button"
                            className={`inline-flex items-center justify-center w-12 h-12 rounded-full transition-colors cursor-pointer ${
                                isBrowserPiP
                                    ? "bg-whatsapp-bright text-[#111b21]"
                                    : "bg-white/15 text-white hover:bg-white/25"
                            }`}
                            onClick={handleToggleBrowserPiP}
                            title="Picture-in-Picture"
                            aria-label="Toggle Picture-in-Picture"
                        >
                            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                                picture_in_picture_alt
                            </span>
                        </button>
                    )}

                    {/* Video-only: Camera On/Off */}
                    {!isVoiceCall && (
                        <button
                            type="button"
                            className={`inline-flex items-center justify-center w-12 h-12 rounded-full transition-colors cursor-pointer ${
                                isVideoEnabled
                                    ? "bg-white text-[#111b21] hover:bg-white/90"
                                    : "bg-white/15 text-white hover:bg-white/25"
                            }`}
                            onClick={toggleVideo}
                            title={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
                            aria-label={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
                        >
                            <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                                {isVideoEnabled ? "videocam" : "videocam_off"}
                            </span>
                        </button>
                    )}

                    {/* Toggle Microphone */}
                    <button
                        type="button"
                        className={`inline-flex items-center justify-center w-12 h-12 rounded-full transition-colors cursor-pointer ${
                            isAudioEnabled
                                ? "bg-white text-[#111b21] hover:bg-white/90"
                                : "bg-white/15 text-white hover:bg-white/25"
                        }`}
                        onClick={toggleAudio}
                        title={isAudioEnabled ? "Mute microphone" : "Unmute microphone"}
                        aria-label={isAudioEnabled ? "Mute microphone" : "Unmute microphone"}
                    >
                        <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                            {isAudioEnabled ? "mic" : "mic_off"}
                        </span>
                    </button>

                    {/* End Call */}
                    <button
                        type="button"
                        className="inline-flex items-center justify-center w-14 h-12 rounded-full bg-[#E53935] hover:bg-[#d32f2f] text-white transition-colors cursor-pointer"
                        onClick={handleEndCall}
                        title="End call"
                        aria-label="End call"
                    >
                        <span className="material-symbols-outlined text-[26px]" aria-hidden="true">call_end</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
