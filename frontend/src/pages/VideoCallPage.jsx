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
    const {
        ref: localBoxRef,
        isDragging: isLocalDragging,
        style: localDragStyle,
        dragProps: localDragProps,
    } = useDraggablePosition({ margin: 12 });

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

            {/* Top Status & Connection Quality Bar (FR-70, FR-71, FR-74, FR-76) */}
            <div className="absolute top-0 left-0 right-0 z-20 p-gutter-md md:p-gutter-lg flex items-center justify-between gap-gutter-sm bg-gradient-to-b from-black/70 to-transparent">
                <div className="flex items-center gap-gutter-sm">
                    <button
                        type="button"
                        onClick={handleMinimizeToInAppPiP}
                        title="Minimize call (Picture-in-Picture)"
                        aria-label="Minimize call"
                        className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                            picture_in_picture_alt
                        </span>
                    </button>
                    <div className="flex flex-col">
                        <span className="font-headline text-title-lg text-white leading-tight">{partnerName}</span>
                        <span className="font-mono text-label-md text-white/80">
                            {isVoiceCall ? "Voice call · " : "Video call · "}
                            {renderStatusLabel()}
                        </span>
                    </div>
                </div>

                {/* Connection Quality Pill (FR-74) */}
                {callStatus === "active" || callStatus === "reconnecting" ? (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/50 backdrop-blur-md border border-white/15">
                        <span className={`material-symbols-outlined text-[18px] ${qualityColor}`} aria-hidden="true">
                            {connectionQuality.level === 1 ? "signal_cellular_1_bar" : "signal_cellular_alt"}
                        </span>
                        <span className="font-label text-label-sm text-white">
                            {connectionQuality.label}
                            {connectionQuality.rttMs !== null ? ` · ${connectionQuality.rttMs}ms` : ""}
                        </span>
                    </div>
                ) : null}
            </div>

            {/* Remote Video or Voice Call Waiting/Active Avatar */}
            {callError && (
                <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-black/75 text-white border border-white/20 font-label text-label-sm shadow-lg max-w-[90vw] truncate">
                    {callError}
                </div>
            )}
            <div className="call-remote-container">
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

            {/* Local Video — Draggable In-page PiP (for Video Calls) */}
            {!isVoiceCall && (
                <div
                    ref={localBoxRef}
                    style={{
                        ...localDragStyle,
                        zIndex: isLocalDragging ? 30 : 15,
                    }}
                    {...localDragProps}
                    title="Hold and drag to move"
                    className={`call-local-container ${!isVideoEnabled ? "video-off" : ""} ${
                        isLocalDragging ? "is-dragging" : ""
                    }`}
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
                                    <span className="material-symbols-outlined text-[32px] text-white/80" aria-hidden="true">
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
                </div>
            )}

            {/* Controls bar */}
            <div className="call-controls">
                <div className="call-controls-inner flex-wrap justify-center relative">
                    {/* Audio Output Switch — Voice Calls Only (Video calls always play on loudspeaker) */}
                    {isVoiceCall && (
                        <div className="relative">
                            <button
                                type="button"
                                className={`call-control-btn ${!isSpeakerOn ? "control-off" : ""}`}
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

                    {/* Toggle Microphone (FR-66) */}
                    <button
                        type="button"
                        className={`call-control-btn ${!isAudioEnabled ? "control-off" : ""}`}
                        onClick={toggleAudio}
                        title={isAudioEnabled ? "Mute microphone" : "Unmute microphone"}
                        aria-label={isAudioEnabled ? "Mute microphone" : "Unmute microphone"}
                    >
                        <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                            {isAudioEnabled ? "mic" : "mic_off"}
                        </span>
                    </button>

                    {/* Video-only controls: Camera On/Off (FR-67), Switch Front/Rear Camera (FR-68), Browser PiP (FR-76) */}
                    {!isVoiceCall && (
                        <>
                            <button
                                type="button"
                                className={`call-control-btn ${!isVideoEnabled ? "control-off" : ""}`}
                                onClick={toggleVideo}
                                title={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
                                aria-label={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                                    {isVideoEnabled ? "videocam" : "videocam_off"}
                                </span>
                            </button>

                            <button
                                type="button"
                                className="call-control-btn"
                                onClick={switchCamera}
                                title={`Switch camera (${facingMode === "user" ? "Front" : "Rear"})`}
                                aria-label="Switch front and rear camera"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                                    flip_camera_ios
                                </span>
                            </button>

                            <button
                                type="button"
                                className={`call-control-btn ${isBrowserPiP ? "bg-whatsapp-bright text-light-on-surface" : ""}`}
                                onClick={handleToggleBrowserPiP}
                                title="Picture-in-Picture"
                                aria-label="Toggle Picture-in-Picture"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                                    picture_in_picture_alt
                                </span>
                            </button>
                        </>
                    )}

                    {/* End Call (FR-63) */}
                    <button
                        type="button"
                        className="call-control-btn control-end"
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
