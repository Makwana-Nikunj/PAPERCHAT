import { useNotifications } from "../context/NotificationContext";
import { useChat } from "../context/ChatContext";
import { useNavigate } from "react-router-dom";

export default function NotificationToasts() {
    const { toasts, dismissToast } = useNotifications();
    const { chats, switchChat } = useChat();
    const navigate = useNavigate();

    if (!toasts || toasts.length === 0) return null;

    const handleOpen = (toast) => {
        dismissToast(toast.id);
        if (toast.chatId) {
            const target = chats.find((c) => Number(c.id) === Number(toast.chatId));
            if (target) {
                switchChat(target);
                navigate("/home");
            }
        }
    };

    return (
        <div className="fixed top-4 right-4 z-[150] flex flex-col gap-2 max-w-xs w-full pointer-events-none">
            {toasts.map((t) => (
                <div
                    key={t.id}
                    onClick={() => handleOpen(t)}
                    className="pointer-events-auto rounded-lg bg-light-surface-container-lowest border border-light-outline-variant shadow-xl p-3 flex items-start gap-2.5 cursor-pointer hover:bg-light-surface-container-low transition-colors"
                >
                    <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                            t.type === "missed_call"
                                ? "bg-light-error-container text-light-on-error-container"
                                : "bg-accent-soft text-light-primary"
                        }`}
                    >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                            {t.type === "missed_call" ? "call_missed" : "chat"}
                        </span>
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="font-title text-title-md text-light-on-surface truncate">{t.title}</div>
                        <div className="font-body text-body-md text-light-on-surface-variant truncate">{t.body}</div>
                    </div>
                    <button
                        type="button"
                        aria-label="Dismiss notification"
                        onClick={(e) => {
                            e.stopPropagation();
                            dismissToast(t.id);
                        }}
                        className="inline-flex items-center justify-center w-6 h-6 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high shrink-0 cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">close</span>
                    </button>
                </div>
            ))}
        </div>
    );
}
