import { useContext } from "react";
import { VideoCallContext, VideoCallMetricsContext } from "./VideoCallContext";

export function useVideoCall() {
    const ctx = useContext(VideoCallContext);
    if (!ctx) throw new Error("useVideoCall must be used inside VideoCallProvider");
    return ctx;
}

export function useVideoCallMetrics() {
    const ctx = useContext(VideoCallMetricsContext);
    if (!ctx) throw new Error("useVideoCallMetrics must be used inside VideoCallProvider");
    return ctx;
}
