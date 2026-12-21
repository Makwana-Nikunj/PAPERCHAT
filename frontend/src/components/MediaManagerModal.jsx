import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api";

function formatBytes(bytes) {
    const num = Number(bytes) || 0;
    if (num < 1024) return `${num} B`;
    if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
    return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export default function MediaManagerModal({
    open,
    onClose,
    storageFullPrompt = false,
    onDeleted,
}) {
    const [items, setItems] = useState([]);
    const [totalBytes, setTotalBytes] = useState(0);
    const [loading, setLoading] = useState(false);
    const [deletingId, setDeletingId] = useState(null);
    const [error, setError] = useState("");

    const loadMedia = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const res = await api.get("/messages/my-media");
            setItems(res.data?.items || []);
            setTotalBytes(res.data?.totalBytes || 0);
        } catch (err) {
            setError(err?.message || "Failed to load uploaded media");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (open) {
            loadMedia();
        }
    }, [open, loadMedia]);

    if (!open) return null;

    const handleDelete = async (item) => {
        setDeletingId(item.id);
        setError("");
        try {
            await api.delete(`/messages/my-media/${item.id}`);
            setItems((prev) => prev.filter((x) => x.id !== item.id));
            setTotalBytes((prev) => Math.max(0, prev - Number(item.file_size || 0)));
            onDeleted?.(item);
        } catch (err) {
            setError(err?.message || "Failed to delete file");
        } finally {
            setDeletingId(null);
        }
    };

    const iconFor = (type) => {
        if (type === "image") return "image";
        if (type === "video") return "videocam";
        if (type === "voice") return "mic";
        if (type === "audio") return "audiotrack";
        return "attach_file";
    };

    return (
        <div className="fixed inset-0 z-[210] bg-black/55 backdrop-blur-xs flex items-center justify-center p-gutter-md">
            <div className="w-full max-w-lg max-h-[85vh] rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl overflow-hidden flex flex-col">
                <div className="px-gutter-lg py-gutter-md bg-light-primary-container text-light-on-primary flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-gutter-sm">
                        <span className="material-symbols-outlined text-[22px]" aria-hidden="true">cloud_queue</span>
                        <h2 className="font-headline text-headline-md">Manage Uploaded Media</h2>
                    </div>
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={onClose}
                        className="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
                    </button>
                </div>

                <div className="p-gutter-md flex flex-col gap-gutter-md overflow-y-auto flex-1">
                    {storageFullPrompt && (
                        <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container font-body text-body-md flex items-start gap-2">
                            <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5" aria-hidden="true">warning</span>
                            <span>
                                <strong>Cloud storage is full.</strong> Please delete some of your previous photos, videos, or audio files below first, then try uploading again.
                            </span>
                        </div>
                    )}

                    <div className="flex items-center justify-between text-label-md font-label text-light-on-surface-variant px-1">
                        <span>{items.length} file{items.length === 1 ? "" : "s"} uploaded</span>
                        <span>Total: {formatBytes(totalBytes)}</span>
                    </div>

                    {error && (
                        <div className="p-2.5 rounded-md bg-light-error-container text-light-on-error-container text-body-md">
                            {error}
                        </div>
                    )}

                    {loading ? (
                        <div className="py-10 flex items-center justify-center">
                            <div className="w-8 h-8 rounded-full border-3 border-light-outline-variant border-t-light-primary animate-spin" />
                        </div>
                    ) : items.length === 0 ? (
                        <div className="py-10 text-center text-body-md text-light-on-surface-variant">
                            No uploaded chat media found.
                        </div>
                    ) : (
                        <ul className="divide-y divide-light-surface-container rounded-lg border border-light-outline-variant/50 overflow-hidden">
                            {items.map((item) => (
                                <li key={item.id} className="p-2.5 flex items-center gap-3 bg-light-surface-container-lowest hover:bg-light-surface-container-low">
                                    <div className="w-12 h-12 rounded-md bg-light-surface-container overflow-hidden flex items-center justify-center shrink-0">
                                        {item.media_type === "image" ? (
                                            <img src={item.url} alt={item.file_name || "Photo"} className="w-full h-full object-cover" />
                                        ) : (
                                            <span className="material-symbols-outlined text-[22px] text-light-primary" aria-hidden="true">
                                                {iconFor(item.media_type)}
                                            </span>
                                        )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <p className="font-title text-title-md text-light-on-surface truncate">
                                            {item.file_name || item.media_type}
                                        </p>
                                        <p className="font-label text-label-sm text-light-on-surface-variant truncate">
                                            Chat with {item.partner_name} · {formatBytes(item.file_size)}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={deletingId === item.id}
                                        onClick={() => handleDelete(item)}
                                        className="px-3 py-1.5 rounded-full bg-light-error-container text-light-on-error-container font-label text-label-sm hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0 flex items-center gap-1"
                                    >
                                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span>
                                        <span>{deletingId === item.id ? "Removing..." : "Delete"}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                <div className="px-gutter-lg py-gutter-sm bg-light-surface-container-low border-t border-light-outline-variant/50 flex justify-end shrink-0">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 rounded-full bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-primary-container cursor-pointer"
                    >
                        Done
                    </button>
                </div>
            </div>
        </div>
    );
}
