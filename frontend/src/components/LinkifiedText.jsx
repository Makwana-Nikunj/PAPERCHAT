import { memo } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";

const ChattlySettings = registerPlugin("ChattlySettings");

const URL_REGEX = /(https?:\/\/[^\s<>"'`]+|www\.[^\s<>"'`]+\.[^\s<>"'`]+)/gi;
const TRAILING_PUNCT_REGEX = /[.,;:!?'"\]]+$/;

function splitTrailingPunctuation(raw) {
    let url = raw;
    let suffix = "";

    while (url.length > 0) {
        const punctMatch = url.match(TRAILING_PUNCT_REGEX);
        if (punctMatch) {
            suffix = punctMatch[0] + suffix;
            url = url.slice(0, -punctMatch[0].length);
            continue;
        }
        if (url.endsWith(")")) {
            const opens = (url.match(/\(/g) || []).length;
            const closes = (url.match(/\)/g) || []).length;
            if (closes > opens) {
                url = url.slice(0, -1);
                suffix = ")" + suffix;
                continue;
            }
        }
        break;
    }

    return { url, suffix };
}

function toSafeHttpHref(displayUrl) {
    if (!displayUrl) return null;
    const candidate = /^www\./i.test(displayUrl) ? `https://${displayUrl}` : displayUrl;
    try {
        const parsed = new URL(candidate);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            return parsed.href;
        }
        return null;
    } catch {
        return null;
    }
}

function LinkifiedText({ text, disabled = false }) {
    if (!text) return null;

    const parts = [];
    let lastIndex = 0;
    URL_REGEX.lastIndex = 0;

    let match;
    while ((match = URL_REGEX.exec(text)) !== null) {
        const start = match.index;
        const rawMatch = match[0];
        if (start > lastIndex) {
            parts.push({ type: "text", value: text.slice(lastIndex, start), key: `t-${lastIndex}` });
        }

        const { url: cleanUrl, suffix } = splitTrailingPunctuation(rawMatch);
        const href = toSafeHttpHref(cleanUrl);

        if (href) {
            parts.push({ type: "link", value: cleanUrl, href, key: `l-${start}` });
        } else {
            parts.push({ type: "text", value: cleanUrl, key: `t-${start}` });
        }

        if (suffix) {
            parts.push({ type: "text", value: suffix, key: `s-${start}` });
        }

        lastIndex = start + rawMatch.length;
    }

    if (lastIndex < text.length) {
        parts.push({ type: "text", value: text.slice(lastIndex), key: `t-${lastIndex}` });
    }

    if (parts.length === 0) return text;

    const handleClick = (e, href) => {
        if (disabled) {
            e.preventDefault();
            return;
        }
        e.stopPropagation();
        if (Capacitor.isNativePlatform()) {
            e.preventDefault();
            ChattlySettings.openExternalUrl({ url: href }).catch(() => {
                window.open(href, "_blank", "noopener,noreferrer");
            });
        }
    };

    return parts.map((part) => {
        if (part.type === "link") {
            return (
                <a
                    key={part.key}
                    href={part.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleClick(e, part.href)}
                    className="text-[#027eb5] underline decoration-[#027eb5]/60 hover:opacity-80 break-all"
                >
                    {part.value}
                </a>
            );
        }
        return part.value;
    });
}

export default memo(LinkifiedText);
