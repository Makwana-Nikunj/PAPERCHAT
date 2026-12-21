import { useEffect, useState } from "react";
import { useVideoCall } from "../context/useVideoCall";

export default function MediaPermissionModal() {
    const { mediaPermissionHelp, setMediaPermissionHelp, incomingCall, acceptCall, rejectCall } = useVideoCall();
    const [checking, setChecking] = useState(false);
    const [liveStatus, setLiveStatus] = useState(null);

    useEffect(() => {
        setLiveStatus(null);
    }, [mediaPermissionHelp]);

    if (!mediaPermissionHelp) return null;

    const micState = liveStatus?.mic ?? mediaPermissionHelp.micState;
    const camState = liveStatus?.cam ?? mediaPermissionHelp.camState;
    const isAndroid = /Android/i.test(navigator.userAgent || "");
    const isBrave = Boolean(navigator.brave) || /Brave/i.test(navigator.userAgent || "");
    const browserName = isBrave ? "Brave" : "your browser";
    const bothOrOneBlocked = micState === "denied" || (mediaPermissionHelp.callType !== "voice" && camState === "denied");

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
            if (incomingCall) {
                acceptCall();
            }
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
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl flex flex-col">
                <div className="px-gutter-lg py-gutter-md bg-light-primary-container text-light-on-primary flex items-center justify-between shrink-0">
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
                        <div className="p-3 rounded-lg bg-light-surface-container-low border border-light-outline-variant/60 font-body text-body-md text-light-on-surface-variant flex flex-col gap-2">
                            {bothOrOneBlocked && (
                                <p className="text-[12px] text-light-on-surface">
                                    <strong>Why there is no popup:</strong> Once blocked at the browser or OS level, websites cannot show a permission popup until you enable it in settings below.
                                </p>
                            )}
                            <div className="flex flex-col gap-1 text-[13px]">
                                <span className="font-title text-title-md text-light-on-surface">Check these in order:</span>
                                <span>
                                    1. Tap the <strong>tune icon</strong> left of the URL → <strong>Permissions</strong> (or <strong>Site settings</strong>) → set <strong>Microphone</strong> &amp; <strong>Camera</strong> to <strong>Allow</strong> (or tap <strong>Reset permissions</strong>), then tap <strong>Reload Page</strong>.
                                </span>
                                <span>
                                    2. In <strong>{browserName}</strong> menu (⋮) → <strong>Settings → Site settings</strong>, make sure global <strong>Microphone</strong> &amp; <strong>Camera</strong> are turned on (Ask / Allowed).
                                </span>
                                {isAndroid && (
                                    <span>
                                        3. In <strong>Android Settings → Apps → {browserName} → Permissions</strong>, allow <strong>Microphone</strong> and <strong>Camera</strong> (if blocked at the phone OS level, browser toggles cannot enable them).
                                    </span>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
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
                                onClick={() => window.location.reload()}
                                className="px-4 py-2 rounded-full bg-light-surface-container text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-high cursor-pointer"
                            >
                                Reload Page
                            </button>
                        )}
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
