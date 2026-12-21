import { useState } from "react";
import { useVideoCall } from "../context/useVideoCall";

export default function MediaPermissionModal() {
    const { mediaPermissionHelp, setMediaPermissionHelp, incomingCall, rejectCall } = useVideoCall();
    const [checking, setChecking] = useState(false);
    const [liveStatus, setLiveStatus] = useState(null);

    if (!mediaPermissionHelp) return null;

    const micState = liveStatus?.mic ?? mediaPermissionHelp.micState;
    const camState = liveStatus?.cam ?? mediaPermissionHelp.camState;

    const handleTestAndRequest = async () => {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return;
        setChecking(true);
        try {
            const wantVideo = mediaPermissionHelp.callType !== "voice";
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: true,
                video: wantVideo,
            });
            stream.getTracks().forEach((t) => t.stop());
            setMediaPermissionHelp(null);
            setLiveStatus(null);
        } catch (err) {
            let mic = micState;
            let cam = camState;
            try {
                if (navigator.permissions?.query) {
                    const mp = await navigator.permissions.query({ name: "microphone" });
                    mic = mp.state;
                    const cp = await navigator.permissions.query({ name: "camera" });
                    cam = cp.state;
                }
            } catch {
                // ignore
            }
            setLiveStatus({ mic, cam, error: err?.message || err?.name });
        } finally {
            setChecking(false);
        }
    };

    const badge = (state) => {
        if (state === "granted") return "bg-accent-soft text-light-primary";
        if (state === "denied") return "bg-light-error-container text-light-on-error-container";
        return "bg-light-surface-container text-light-on-surface-variant";
    };

    const labelFor = (state) => {
        if (state === "granted") return "Allowed";
        if (state === "denied") return "Blocked";
        if (state === "prompt") return "Ask";
        return "Unknown";
    };

    return (
        <div className="fixed inset-0 z-[220] bg-black/55 backdrop-blur-xs flex items-center justify-center p-gutter-md">
            <div className="w-full max-w-md rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl overflow-hidden flex flex-col">
                <div className="px-gutter-lg py-gutter-md bg-light-primary-container text-light-on-primary flex items-center justify-between">
                    <div className="flex items-center gap-gutter-sm">
                        <span className="material-symbols-outlined text-[22px]" aria-hidden="true">mic_off</span>
                        <h2 className="font-headline text-headline-md">Permission Needed</h2>
                    </div>
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={() => {
                            setMediaPermissionHelp(null);
                            setLiveStatus(null);
                        }}
                        className="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
                    </button>
                </div>

                <div className="p-gutter-lg flex flex-col gap-gutter-md text-light-on-surface">
                    <p className="font-body text-body-md text-light-on-surface">
                        {liveStatus?.error || mediaPermissionHelp.message}
                    </p>

                    <div className="flex flex-wrap gap-2">
                        <span className={`px-3 py-1 rounded-full font-label text-label-sm ${badge(micState)}`}>
                            Microphone: {labelFor(micState)}
                        </span>
                        {mediaPermissionHelp.callType !== "voice" && (
                            <span className={`px-3 py-1 rounded-full font-label text-label-sm ${badge(camState)}`}>
                                Camera: {labelFor(camState)}
                            </span>
                        )}
                        <span className="px-3 py-1 rounded-full font-mono text-[11px] bg-light-surface-container text-light-on-surface-variant">
                            {mediaPermissionHelp.errorName}
                        </span>
                    </div>

                    {!mediaPermissionHelp.isSecure ? (
                        <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container font-body text-body-md">
                            Your browser blocks camera and microphone on non-HTTPS addresses. Open the deployed{" "}
                            <strong>HTTPS (Vercel)</strong> URL or <strong>http://localhost:5173</strong>.
                        </div>
                    ) : (
                        <div className="p-3 rounded-lg bg-light-surface-container-low border border-light-outline-variant/60 font-body text-body-md text-light-on-surface-variant flex flex-col gap-1">
                            <span className="font-title text-title-md text-light-on-surface">How to allow access:</span>
                            <span>1. Tap the <strong>tune / lock icon</strong> in your browser address bar.</span>
                            <span>2. Open <strong>Permissions</strong> and set <strong>Microphone</strong> &amp; <strong>Camera</strong> to <strong>Allow</strong>.</span>
                            <span>3. Tap <strong>Allow / Retry</strong> below.</span>
                        </div>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-1">
                        {incomingCall && (
                            <button
                                type="button"
                                onClick={() => {
                                    setMediaPermissionHelp(null);
                                    setLiveStatus(null);
                                    rejectCall();
                                }}
                                className="px-4 py-2 rounded-full bg-light-error-container text-light-on-error-container font-label text-label-md cursor-pointer"
                            >
                                Decline Call
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => {
                                setMediaPermissionHelp(null);
                                setLiveStatus(null);
                            }}
                            className="px-4 py-2 rounded-full bg-light-surface-container-low border border-light-outline-variant text-light-on-surface font-label text-label-md cursor-pointer"
                        >
                            Close
                        </button>
                        {mediaPermissionHelp.isSecure && (
                            <button
                                type="button"
                                disabled={checking}
                                onClick={handleTestAndRequest}
                                className="px-4 py-2 rounded-full bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-primary-container disabled:opacity-60 cursor-pointer"
                            >
                                {checking ? "Checking..." : "Allow / Retry"}
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
