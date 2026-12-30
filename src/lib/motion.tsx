import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { formatBytes, formatCount } from "@/lib/format";

/** Apple/macOS-tuned smooth ease-out curve. */
export const MAC_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Snappy macOS spring for active pills, panels, and selection indicators. */
export const MAC_SPRING = {
  type: "spring" as const,
  stiffness: 520,
  damping: 38,
  mass: 0.75,
};

/** Gentle spring for larger panes (Preview pane, Dual pane, Miller columns). */
export const PANE_SPRING = {
  type: "spring" as const,
  stiffness: 400,
  damping: 36,
  mass: 0.85,
};

export const PANEL_TRANSITION = {
  duration: 0.2,
  ease: MAC_EASE,
};

export const FAST_TRANSITION = {
  duration: 0.14,
  ease: MAC_EASE,
};

/** Subtle horizontal macOS error shake (e.g. clicking a Protected path). */
export const ERROR_SHAKE_X = [0, -5, 5, -3.5, 3.5, -1.5, 1.5, 0];

function useAnimatedValue(target: number, durationMs = 260): number {
  const reduced = useReducedMotion();
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);

  useEffect(() => {
    if (reduced || !Number.isFinite(target)) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }
    const startVal = currentRef.current;
    if (startVal === target) return;

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - t, 3);
      const next = startVal + (target - startVal) * eased;
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        currentRef.current = target;
        setDisplay(target);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [durationMs, reduced, target]);

  return display;
}

export function AnimatedBytes({
  bytes,
  decimals = 1,
  className,
}: {
  bytes: number;
  decimals?: number;
  className?: string;
}) {
  const value = useAnimatedValue(bytes, 240);
  return <span className={className}>{formatBytes(Math.max(0, value), decimals)}</span>;
}

export function AnimatedCount({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  const value = useAnimatedValue(count, 220);
  return <span className={className}>{formatCount(Math.round(Math.max(0, value)))}</span>;
}
