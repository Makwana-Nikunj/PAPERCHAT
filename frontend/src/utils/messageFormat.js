export const SWIPE_REPLY_THRESHOLD = 48;

const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const DATE_FMT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

const timeCache = new Map();
let dateCacheDay = "";
const dateCache = new Map();

export function parseUTC(dateStr) {
    if (!dateStr) return new Date();
    const s = String(dateStr);
    if (!s.endsWith("Z") && !/[+-]\d{2}:?\d{2}$/.test(s)) {
        return new Date(s + "Z");
    }
    return new Date(s);
}

export function formatTime(dateStr) {
    if (!dateStr) return "";
    let cached = timeCache.get(dateStr);
    if (cached === undefined) {
        cached = TIME_FMT.format(parseUTC(dateStr));
        if (timeCache.size > 2000) timeCache.clear();
        timeCache.set(dateStr, cached);
    }
    return cached;
}

export function formatDateLabel(dateStr) {
    if (!dateStr) return "";
    const now = new Date();
    const todayStr = now.toDateString();
    if (dateCacheDay !== todayStr) {
        dateCacheDay = todayStr;
        dateCache.clear();
    }
    let cached = dateCache.get(dateStr);
    if (cached === undefined) {
        const date = parseUTC(dateStr);
        const dateStrVal = date.toDateString();
        if (dateStrVal === todayStr) {
            cached = "Today";
        } else {
            const yesterday = new Date(now);
            yesterday.setDate(now.getDate() - 1);
            cached = dateStrVal === yesterday.toDateString() ? "Yesterday" : DATE_FMT.format(date);
        }
        if (dateCache.size > 2000) dateCache.clear();
        dateCache.set(dateStr, cached);
    }
    return cached;
}
