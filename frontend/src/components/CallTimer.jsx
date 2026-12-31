import { memo, useEffect, useRef } from "react";

function formatDuration(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Zero-rerender, drift-proof call duration timer.
 * Updates textContent directly via ref from `startedAt` timestamp
 * and pauses ticking while the tab/app is hidden.
 */
const CallTimer = memo(function CallTimer({ startedAt, className = "" }) {
    const ref = useRef(null);

    useEffect(() => {
        const el = ref.current;
        if (!el || !startedAt) {
            if (el) el.textContent = "00:00";
            return undefined;
        }

        let intervalId = null;

        const update = () => {
            if (!ref.current) return;
            const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
            ref.current.textContent = formatDuration(sec);
        };

        const start = () => {
            if (intervalId !== null) return;
            update();
            intervalId = setInterval(update, 1000);
        };

        const stop = () => {
            if (intervalId !== null) {
                clearInterval(intervalId);
                intervalId = null;
            }
        };

        const handleVisibilityChange = () => {
            if (document.hidden) stop();
            else start();
        };

        if (!document.hidden) start();
        else update();

        document.addEventListener("visibilitychange", handleVisibilityChange);
        return () => {
            stop();
            document.removeEventListener("visibilitychange", handleVisibilityChange);
        };
    }, [startedAt]);

    return (
        <span ref={ref} className={className}>
            00:00
        </span>
    );
});

export default CallTimer;
