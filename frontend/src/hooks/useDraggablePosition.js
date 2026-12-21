import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Enables smooth touch + mouse drag positioning for floating UI boxes (e.g. local call video & PiP).
 * Keeps the element clamped inside the viewport and preserves child button clicks.
 */
export function useDraggablePosition({ margin = 12, ignoreInteractive = true } = {}) {
    const ref = useRef(null);
    const dragRef = useRef(null);
    const suppressClickRef = useRef(false);
    const [position, setPosition] = useState(null);
    const [isDragging, setIsDragging] = useState(false);

    const clamp = useCallback(
        (x, y, width, height) => {
            const maxX = Math.max(margin, window.innerWidth - width - margin);
            const maxY = Math.max(margin, window.innerHeight - height - margin);
            return {
                x: Math.min(Math.max(margin, x), maxX),
                y: Math.min(Math.max(margin, y), maxY),
            };
        },
        [margin]
    );

    const cleanupListeners = useCallback(() => {
        if (!dragRef.current) return;
        const { onMove, onEnd } = dragRef.current;
        if (onMove) window.removeEventListener("pointermove", onMove);
        if (onEnd) {
            window.removeEventListener("pointerup", onEnd);
            window.removeEventListener("pointercancel", onEnd);
        }
        dragRef.current = null;
    }, []);

    useEffect(() => cleanupListeners, [cleanupListeners]);

    // Re-clamp dragged box if viewport resizes or rotates
    useEffect(() => {
        if (!position) return;
        const onResize = () => {
            const el = ref.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            setPosition((prev) => {
                if (!prev) return prev;
                const clamped = clamp(prev.x, prev.y, rect.width, rect.height);
                if (clamped.x === prev.x && clamped.y === prev.y) return prev;
                return clamped;
            });
        };
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, [position, clamp]);

    const onPointerDown = useCallback(
        (e) => {
            if (e.pointerType === "mouse" && e.button !== 0) return;
            if (ignoreInteractive && e.target?.closest?.("button, a, input, select, textarea, [data-no-drag='true']")) {
                return;
            }
            const el = ref.current;
            if (!el) return;

            cleanupListeners();

            const rect = el.getBoundingClientRect();
            const state = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                originX: rect.left,
                originY: rect.top,
                width: rect.width,
                height: rect.height,
                moved: false,
                onMove: null,
                onEnd: null,
            };

            const onMove = (moveEvent) => {
                if (moveEvent.pointerId !== state.pointerId) return;
                const dx = moveEvent.clientX - state.startX;
                const dy = moveEvent.clientY - state.startY;
                if (!state.moved && Math.hypot(dx, dy) < 4) return;

                if (!state.moved) {
                    state.moved = true;
                    setIsDragging(true);
                }
                moveEvent.preventDefault();
                setPosition(clamp(state.originX + dx, state.originY + dy, state.width, state.height));
            };

            const onEnd = (endEvent) => {
                if (endEvent.pointerId !== state.pointerId) return;
                if (state.moved) {
                    suppressClickRef.current = true;
                    setTimeout(() => {
                        suppressClickRef.current = false;
                    }, 80);
                }
                setIsDragging(false);
                cleanupListeners();
            };

            state.onMove = onMove;
            state.onEnd = onEnd;
            dragRef.current = state;

            window.addEventListener("pointermove", onMove, { passive: false });
            window.addEventListener("pointerup", onEnd);
            window.addEventListener("pointercancel", onEnd);
        },
        [ignoreInteractive, cleanupListeners, clamp]
    );

    const onClickCapture = useCallback((e) => {
        if (suppressClickRef.current) {
            e.preventDefault();
            e.stopPropagation();
            suppressClickRef.current = false;
        }
    }, []);

    const style = position
        ? {
              position: "fixed",
              left: `${position.x}px`,
              top: `${position.y}px`,
              right: "auto",
              bottom: "auto",
              touchAction: "none",
              userSelect: "none",
              cursor: isDragging ? "grabbing" : "grab",
              transition: isDragging ? "none" : undefined,
          }
        : {
              touchAction: "none",
              userSelect: "none",
              cursor: isDragging ? "grabbing" : "grab",
          };

    const resetPosition = useCallback(() => setPosition(null), []);

    return {
        ref,
        position,
        isDragging,
        style,
        resetPosition,
        dragProps: {
            onPointerDown,
            onClickCapture,
            onContextMenu: (e) => e.preventDefault(),
        },
    };
}
