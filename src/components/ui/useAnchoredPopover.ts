import { useLayoutEffect, useState } from "react";

export type PopoverPosition = {
  top: number;
  left: number;
  width: number;
};

interface UseAnchoredPopoverOptions {
  /** Preferred popover width (viewport-clamped). */
  width: number;
  /** Wider width from the `sm` breakpoint up. */
  smWidth?: number;
  /** Which edge of the trigger the popover aligns to. */
  align?: "left" | "right";
  gap?: number;
  /** Minimum distance from the viewport edges. */
  margin?: number;
}

/**
 * Positions a popover relative to its trigger and keeps it fully inside the
 * viewport. Used by header popovers so they stay usable at 320px and do not
 * depend on a fragile `right-0`/`left-0` combination.
 */
export function useAnchoredPopover(
  open: boolean,
  triggerRef: React.RefObject<HTMLElement | null>,
  { width, smWidth, align = "right", gap = 6, margin = 8 }: UseAnchoredPopoverOptions
): PopoverPosition | null {
  const [pos, setPos] = useState<PopoverPosition | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }

    const update = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const isWide = window.innerWidth >= 640;
      const popoverWidth = Math.min(
        smWidth && isWide ? smWidth : width,
        window.innerWidth - margin * 2
      );
      const anchor = align === "left" ? rect.left : rect.right;
      const left = Math.min(
        Math.max(margin, anchor - (align === "left" ? 0 : popoverWidth)),
        window.innerWidth - margin - popoverWidth
      );
      const next = { top: rect.bottom + gap, left, width: popoverWidth };
      setPos((prev) =>
        prev &&
        Math.abs(prev.top - next.top) < 1 &&
        Math.abs(prev.left - next.left) < 1 &&
        prev.width === next.width
          ? prev
          : next
      );
    };

    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, triggerRef, width, smWidth, align, gap, margin]);

  return pos;
}