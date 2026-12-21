// Web Audio API notification sound synthesizer (FR-118)

let audioCtx = null;

function getAudioContext() {
    if (typeof window === "undefined") return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
        audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
    }
    return audioCtx;
}

function playTone(ctx, freq, startOffset, duration, type = "sine", gainVal = 0.14) {
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
}

export const NOTIFICATION_SOUNDS = [
    { id: "chime", label: "Chime (Default)" },
    { id: "pop", label: "Bubble Pop" },
    { id: "bell", label: "Classic Bell" },
    { id: "soft", label: "Soft Pulse" },
    { id: "none", label: "Silent" },
];

export function playNotificationSound(soundId = "chime") {
    if (soundId === "none") return;
    const ctx = getAudioContext();
    if (!ctx) return;

    try {
        if (soundId === "pop") {
            playTone(ctx, 520, 0, 0.09, "sine", 0.18);
            playTone(ctx, 780, 0.04, 0.08, "sine", 0.12);
        } else if (soundId === "bell") {
            playTone(ctx, 1046.5, 0, 0.35, "triangle", 0.16);
            playTone(ctx, 1567.98, 0.02, 0.3, "sine", 0.08);
        } else if (soundId === "soft") {
            playTone(ctx, 440, 0, 0.18, "sine", 0.08);
        } else {
            // chime
            playTone(ctx, 587.33, 0, 0.16, "sine", 0.14);
            playTone(ctx, 880, 0.11, 0.24, "sine", 0.14);
        }
    } catch {
        // Ignore audio context autoplay restrictions before first user interaction
    }
}

export function playCallRingtoneBurst() {
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
        playTone(ctx, 440, 0, 0.25, "sine", 0.12);
        playTone(ctx, 480, 0, 0.25, "sine", 0.12);
        playTone(ctx, 440, 0.35, 0.25, "sine", 0.12);
        playTone(ctx, 480, 0.35, 0.25, "sine", 0.12);
    } catch {
        // ignore
    }
}
