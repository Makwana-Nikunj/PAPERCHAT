import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

const INITIAL_META = {
    versionName: import.meta.env.VITE_APK_VERSION || "1.0",
    hash: import.meta.env.VITE_APK_HASH || "latest",
    size: Number(import.meta.env.VITE_APK_SIZE || 0),
};

function formatMb(bytes) {
    if (!bytes || !Number.isFinite(bytes)) return "";
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildApkDownloadUrl(meta = INITIAL_META) {
    return `/chattly.apk?v=${encodeURIComponent(meta?.hash || "latest")}`;
}

/**
 * Renders a download CTA for the latest Android APK on web browsers.
 * Automatically picks up new APK builds via /apk-meta.json & cache-busted URLs.
 * Hidden automatically when running inside the Capacitor Android app.
 */
export default function ApkDownloadButton({ variant = "outline", className = "" }) {
    const isNative = Capacitor.isNativePlatform();
    const [meta, setMeta] = useState(INITIAL_META);

    useEffect(() => {
        if (isNative) return undefined;
        let cancelled = false;

        fetch(`/apk-meta.json?t=${Date.now()}`, { cache: "no-store" })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (!cancelled && data?.available && data?.hash) {
                    setMeta({
                        versionName: data.versionName || INITIAL_META.versionName,
                        hash: data.hash,
                        size: Number(data.size || 0),
                    });
                }
            })
            .catch(() => {
                // fall back silently to build-time metadata
            });

        return () => {
            cancelled = true;
        };
    }, [isNative]);

    if (isNative) {
        return null;
    }

    const downloadHref = buildApkDownloadUrl(meta);
    const sizeText = formatMb(meta.size);
    const versionBadge = sizeText ? `v${meta.versionName} · ${sizeText}` : `v${meta.versionName}`;

    if (variant === "banner") {
        return (
            <div className={`border-t border-light-outline-variant/50 bg-light-surface-container-low px-gutter-md py-gutter-sm pr-24 md:pr-gutter-md flex items-center justify-between gap-gutter-sm shrink-0 ${className}`}>
                <div className="flex items-center gap-gutter-sm min-w-0">
                    <span className="material-symbols-outlined text-[20px] text-light-primary shrink-0" aria-hidden="true">
                        android
                    </span>
                    <div className="min-w-0 flex flex-col">
                        <span className="font-label text-label-md text-light-on-surface truncate">
                            Chattly for Android ({versionBadge})
                        </span>
                        <span className="font-body text-[12px] text-light-on-surface-variant truncate">
                            Get native call &amp; lock-screen alerts
                        </span>
                    </div>
                </div>
                <a
                    href={downloadHref}
                    download="chattly.apk"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-light-primary text-light-on-primary hover:bg-light-primary-container font-label text-label-sm shrink-0 transition-colors"
                >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">download</span>
                    <span>APK</span>
                </a>
            </div>
        );
    }

    if (variant === "pill") {
        return (
            <a
                href={downloadHref}
                download="chattly.apk"
                className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-low shadow-xs font-label text-label-md transition-colors ${className}`}
            >
                <span className="material-symbols-outlined text-[18px] text-light-primary" aria-hidden="true">android</span>
                <span>Download Android App ({versionBadge})</span>
            </a>
        );
    }

    return (
        <a
            href={downloadHref}
            download="chattly.apk"
            className={`inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-10 rounded-full bg-light-surface-container-lowest text-light-primary border border-light-outline-variant hover:bg-light-surface-container-high transition-colors ${className}`}
        >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">download</span>
            <span className="font-label text-label-lg">Download Android App ({versionBadge})</span>
        </a>
    );
}
