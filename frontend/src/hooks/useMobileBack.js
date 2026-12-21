import { useEffect, useRef } from "react";

/**
 * Ensures subpages (/profile, /add-user, /chat/:id, /call/:id, /home?chat=:id)
 * always have /home behind them in browser history so pressing the phone's
 * hardware/gesture Back button goes back to /home instead of exiting the app.
 */
export function useEnsureHomeBackEntry(enabled = true) {
    useEffect(() => {
        if (!enabled || typeof window === "undefined") return;
        const currentUrl = window.location.pathname + window.location.search + window.location.hash;
        if (currentUrl === "/home" || currentUrl === "/") return;

        const state = window.history.state;
        const isRootEntry = !state || state.idx === 0;
        if (!isRootEntry || state?.__homeSeeded) return;

        window.history.replaceState({ ...(state || {}), idx: 0, __homeSeeded: true }, "", "/home");
        window.history.pushState({ idx: 1, __homeSeeded: true }, "", currentUrl);
    }, [enabled]);
}

/**
 * Navigate one step back when a SPA history entry exists, otherwise go to /home.
 */
export function navigateBackOrHome(navigate) {
    if (typeof window !== "undefined" && window.history.state?.idx > 0) {
        navigate(-1);
    } else {
        navigate("/home", { replace: true });
    }
}

/**
 * Pushes a lightweight browser history entry while a modal/lightbox is open so
 * pressing the phone Back button closes the overlay instead of leaving the page.
 */
export function useHistoryBackOverlay(isOpen, onClose) {
    const onCloseRef = useRef(onClose);
    const overlayIdRef = useRef(null);

    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        if (!isOpen || typeof window === "undefined") return;

        const id = `overlay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        overlayIdRef.current = id;

        const prevState = window.history.state || {};
        window.history.pushState({ ...prevState, __chattlyOverlay: id }, "", window.location.href);

        const handlePopState = () => {
            if (overlayIdRef.current === id) {
                overlayIdRef.current = null;
                onCloseRef.current?.();
            }
        };

        window.addEventListener("popstate", handlePopState);
        return () => {
            window.removeEventListener("popstate", handlePopState);
            if (overlayIdRef.current === id) {
                overlayIdRef.current = null;
                if (window.history.state?.__chattlyOverlay === id) {
                    window.history.back();
                }
            }
        };
    }, [isOpen]);
}
