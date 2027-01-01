import type { ReactNode } from "react";
import { Toaster as RefractToaster, toast as refractToast } from "refract-ui";

export interface PierToastOptions {
  description?: ReactNode;
  duration?: number;
  actions?: Array<{
    label: string;
    onClick: () => void;
    variant?: string;
  }>;
  action?: {
    label: string;
    onClick: () => void;
  };
}

function normalizeAction(opts?: PierToastOptions) {
  if (opts?.action) return { label: opts.action.label, onClick: opts.action.onClick };
  const first = opts?.actions?.[0];
  if (first) return { label: first.label, onClick: first.onClick };
  return undefined;
}

function show(
  title: ReactNode,
  tone: "neutral" | "success" | "danger",
  opts?: PierToastOptions,
): string {
  return refractToast({
    title,
    description: opts?.description,
    tone,
    duration: opts?.duration,
    action: normalizeAction(opts),
  });
}

function toastFn(title: ReactNode, opts?: PierToastOptions): string {
  return show(title, "neutral", opts);
}

export const toast = Object.assign(toastFn, {
  success: (title: ReactNode, opts?: PierToastOptions) => show(title, "success", opts),
  error: (title: ReactNode, opts?: PierToastOptions) => show(title, "danger", opts),
  info: (title: ReactNode, opts?: PierToastOptions) => show(title, "neutral", opts),
  warning: (title: ReactNode, opts?: PierToastOptions) => show(title, "neutral", opts),
  dismiss: (id?: string) => refractToast.dismiss(id),
});

export function Toaster({
  position = "bottom-end",
}: {
  position?: "top" | "top-start" | "top-end" | "bottom" | "bottom-start" | "bottom-end" | "top-right" | "bottom-right" | "top-left" | "bottom-left";
}) {
  const mapped: "top" | "top-start" | "top-end" | "bottom" | "bottom-start" | "bottom-end" =
    position === "top-right"
      ? "top-end"
      : position === "bottom-right"
        ? "bottom-end"
        : position === "top-left"
          ? "top-start"
          : position === "bottom-left"
            ? "bottom-start"
            : position;
  return <RefractToaster position={mapped} limit={3} label="Notifications" closeLabel="Dismiss" />;
}
