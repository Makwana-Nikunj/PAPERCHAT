import { Capacitor, registerPlugin } from "@capacitor/core";

const ChattlySettings = registerPlugin("ChattlySettings");

const DEFAULT_API_URL = import.meta.env.PROD
    ? "https://chattly-ytdr.onrender.com/api"
    : "http://localhost:3000/api";
const BASE_URL = import.meta.env.VITE_API_URL || DEFAULT_API_URL;

function getAccessToken() {
    return localStorage.getItem("accessToken");
}

function setAccessToken(token) {
    if (token) {
        localStorage.setItem("accessToken", token);
    } else {
        localStorage.removeItem("accessToken");
    }
}

function getRefreshToken() {
    return localStorage.getItem("refreshToken");
}

function setRefreshToken(token) {
    if (token) {
        localStorage.setItem("refreshToken", token);
    } else {
        localStorage.removeItem("refreshToken");
    }
}

let refreshPromise = null;

async function refreshToken() {
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
        try {
            const savedRefresh = getRefreshToken();
            const res = await fetch(`${BASE_URL}/users/refresh-token`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(savedRefresh ? { refreshToken: savedRefresh } : {}),
                credentials: "include",
            });
            if (!res.ok) throw new Error("Refresh failed");
            const json = await res.json();
            const newToken = json.data?.accessToken;
            setAccessToken(newToken);
            if (json.data?.refreshToken) {
                setRefreshToken(json.data.refreshToken);
            }
            return newToken;
        } catch {
            setAccessToken(null);
            setRefreshToken(null);
            return null;
        } finally {
            refreshPromise = null;
        }
    })();
    return refreshPromise;
}

async function request(endpoint, options = {}) {
    const token = getAccessToken();
    const headers = { ...options.headers };

    if (token) {
        headers["Authorization"] = `Bearer ${token}`;
    }

    // Don't set Content-Type for FormData (browser sets it with boundary)
    if (!(options.body instanceof FormData)) {
        headers["Content-Type"] = "application/json";
    }

    let res = await fetch(`${BASE_URL}${endpoint}`, {
        ...options,
        headers,
        credentials: "include",
    });

    // If 401, try refreshing the token once
    if (res.status === 401 && endpoint !== "/users/login" && endpoint !== "/users/register") {
        const newToken = await refreshToken();
        if (newToken) {
            headers["Authorization"] = `Bearer ${newToken}`;
            res = await fetch(`${BASE_URL}${endpoint}`, {
                ...options,
                headers,
                credentials: "include",
            });
        }
    }

    let json;
    try {
        json = await res.json();
    } catch {
        throw new Error(`Server error (${res.status})`);
    }
    if (!res.ok) {
        const err = new Error(json.message || "Request failed");
        err.status = res.status;
        err.errors = json.errors || [];
        throw err;
    }
    return json;
}

const api = {
    get: (endpoint) => request(endpoint, { method: "GET" }),
    post: (endpoint, body) =>
        request(endpoint, {
            method: "POST",
            body: body instanceof FormData ? body : JSON.stringify(body),
        }),
    put: (endpoint, body) =>
        request(endpoint, {
            method: "PUT",
            body: JSON.stringify(body),
        }),
    patch: (endpoint, body) =>
        request(endpoint, {
            method: "PATCH",
            body: body instanceof FormData ? body : JSON.stringify(body),
        }),
    delete: (endpoint) => request(endpoint, { method: "DELETE" }),
};

/**
 * Upload chat media via XMLHttpRequest to support real upload progress (FR-56)
 * and cancellation via AbortSignal (FR-57).
 */
async function uploadChatMedia(chatId, formData, { onProgress, signal } = {}) {
    const runXhr = (token) =>
        new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(new DOMException("Upload cancelled", "AbortError"));
                return;
            }

            const xhr = new XMLHttpRequest();
            xhr.open("POST", `${BASE_URL}/messages/${chatId}/media`, true);
            xhr.withCredentials = true;
            if (token) {
                xhr.setRequestHeader("Authorization", `Bearer ${token}`);
            }

            const handleAbort = () => {
                xhr.abort();
            };
            signal?.addEventListener("abort", handleAbort, { once: true });

            xhr.upload.onprogress = (evt) => {
                if (evt.lengthComputable && typeof onProgress === "function") {
                    const pct = Math.min(100, Math.round((evt.loaded / evt.total) * 100));
                    onProgress(pct, evt.loaded, evt.total);
                }
            };

            xhr.onload = () => {
                signal?.removeEventListener("abort", handleAbort);
                let json = null;
                try {
                    json = JSON.parse(xhr.responseText || "{}");
                } catch {
                    json = null;
                }
                if (xhr.status >= 200 && xhr.status < 300) {
                    resolve(json);
                } else {
                    const err = new Error(json?.message || `Upload failed (${xhr.status})`);
                    err.status = xhr.status;
                    err.errors = json?.errors || [];
                    reject(err);
                }
            };

            xhr.onerror = () => {
                signal?.removeEventListener("abort", handleAbort);
                reject(new Error("Network error during upload"));
            };

            xhr.onabort = () => {
                signal?.removeEventListener("abort", handleAbort);
                reject(new DOMException("Upload cancelled", "AbortError"));
            };

            xhr.send(formData);
        });

    try {
        return await runXhr(getAccessToken());
    } catch (err) {
        if (err.status === 401) {
            const newToken = await refreshToken();
            if (newToken) {
                return await runXhr(newToken);
            }
        }
        throw err;
    }
}

/**
 * Download media with native Android DownloadManager in APK (saves directly to Downloads/Chattly),
 * or streaming byte progress + <a download> on web (FR-53 & FR-56).
 */
async function downloadMediaWithProgress(url, fileName, onProgress, mimeType = "") {
    if (!url) throw new Error("Download URL is missing");

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
        if (typeof onProgress === "function") onProgress(50);
        try {
            const res = await ChattlySettings.downloadMedia({
                url,
                fileName: fileName || "chattly-media",
                mimeType: mimeType || "",
            });
            if (typeof onProgress === "function") onProgress(100);
            return { native: true, ...(res || {}) };
        } catch (err) {
            console.warn("Native DownloadManager failed, opening external browser:", err);
            await ChattlySettings.openExternalUrl({ url });
            if (typeof onProgress === "function") onProgress(100);
            return { native: true, external: true };
        }
    }

    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed (${res.status})`);

    const total = Number(res.headers.get("content-length")) || 0;
    const reader = res.body?.getReader?.();

    let blob;
    if (reader) {
        const chunks = [];
        let loaded = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            loaded += value.length;
            if (total > 0 && typeof onProgress === "function") {
                onProgress(Math.min(100, Math.round((loaded / total) * 100)));
            }
        }
        blob = new Blob(chunks);
    } else {
        blob = await res.blob();
    }

    if (typeof onProgress === "function") onProgress(100);

    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = fileName || "chattly-media";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    return { native: false };
}

export { api, getAccessToken, setAccessToken, getRefreshToken, setRefreshToken, uploadChatMedia, downloadMediaWithProgress };
