"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { cx } from "@/utils/cx";
import { Cloth, ClothRenderer, paintPanel } from "./cloth-select-engine";
import "./cloth-select.css";

/* ══ Cloth Select ═════════════════════════════════════════
   PinUI Cloth Select (https://www.pinui.xyz/components/cloth-select)
   adapted for Pier with BoardUI semantic tokens, compact toolbar sizing,
   and controlled key/label options.

   A select whose menu is a sheet of cloth. It falls out of the
   trigger bunched like an accordion, swings and settles flat; it
   is yanked back up into the trigger to close. Once it is open,
   press and drag anywhere on it and the fabric stretches toward
   your hand from its pinned top edge, then recoils and wobbles
   flat when you let go.

   The cloth is a Verlet sheet drawn with WebGL, textured with a
   rasterised copy of the real menu, so the hand-off between the
   cloth and the live, clickable list is pixel-exact. The list
   underneath is an ordinary listbox: arrows, Home/End, Page keys,
   type-ahead, Enter, Escape. Any key or click mid-fall snaps the
   cloth flat. Without WebGL, or with reduced motion, it is a
   plain select that opens and closes at once.
   cloth-select-engine.ts is the simulation and the renderer. */

const DEFAULT_OPTIONS = ["Under 18", "18–24", "25–34", "35–44", "45–54", "55 and over"];

type Phase = "closed" | "opening" | "open" | "closing";

const SIDE = 28; // compact canvas bleed so the cloth stays inside toolbars
const BOTTOM = 44;
const STEP = 1 / 120;
const GRAB_SIDE = 72; // compact grab canvas bleed (px) on each side
const GRAB_TOP = 48;
const GRAB_BOTTOM = 96;
const PULL_LIMIT = 110; // tauter rubber-band scale for macOS feel
const GRAB_STIFFNESS = 0.28; // firmer fabric response
// Release is a lightly damped spring: subtle recoil before settling flat.
const RELEASE_SPRING = 0.042;
const RELEASE_DAMPING = 0.945;
const DRAG_SLOP = 6; // px of travel before a press becomes a grab

const smoothstep = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};

const hideCanvas = (canvas: HTMLCanvasElement) => {
  canvas.style.visibility = "hidden";
  canvas.style.width = "0px";
  canvas.style.height = "0px";
};

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

export type ClothSelectOption =
  | string
  | {
      id: string;
      label: string;
    };

type NormalizedOption = {
  id: string;
  label: string;
};

export type ClothSelectProps = {
  /** Choices as strings or `{ id, label }` objects. */
  options?: ClothSelectOption[];
  /** Optional visible field label above the trigger. */
  label?: string;
  /** Accessible name when no visible `label` is provided. */
  "aria-label"?: string;
  placeholder?: string;
  /** Uncontrolled initial value (option id or string label). */
  defaultValue?: string | null;
  /** Controlled selected option id. */
  selectedKey?: string | null;
  /** Called with the picked option id. */
  onSelectionChange?: (key: string) => void;
  /** Alias for PinUI compatibility; called with the picked option id. */
  onChange?: (value: string) => void;
  onOpenChange?: (open: boolean) => void;
  /** Visual density: `sm` matches Pier toolbars (30px); `md` matches PinUI pill (44px). */
  size?: "sm" | "md";
  /** Horizontal alignment of the dropdown panel relative to the trigger. */
  align?: "start" | "end";
  /** Optional override; defaults to following the document `.dark` class automatically. */
  theme?: "light" | "dark";
  className?: string;
  triggerClassName?: string;
};

export default function ClothSelect({
  options = DEFAULT_OPTIONS,
  label,
  "aria-label": ariaLabel,
  placeholder = "Select an option",
  defaultValue = null,
  selectedKey,
  onSelectionChange,
  onChange,
  onOpenChange,
  size = "md",
  align = "start",
  theme,
  className,
  triggerClassName,
}: ClothSelectProps) {
  const id = useId();
  const normalizedOptions = useMemo<NormalizedOption[]>(
    () =>
      options.map((opt) =>
        typeof opt === "string" ? { id: opt, label: opt } : { id: opt.id, label: opt.label },
      ),
    [options],
  );

  const isControlled = selectedKey !== undefined;
  const [internalValue, setInternalValue] = useState<string | null>(defaultValue);
  const value = isControlled ? selectedKey : internalValue;
  const selectedOption = useMemo(
    () => normalizedOptions.find((o) => o.id === value) ?? null,
    [normalizedOptions, value],
  );

  const [phase, setPhase] = useState<Phase>("closed");
  const [active, setActive] = useState(() => {
    if (!value) return 0;
    const idx = normalizedOptions.findIndex((o) => o.id === value);
    return Math.max(0, idx);
  });

  useEffect(() => {
    if (normalizedOptions.length === 0) {
      setActive(0);
      return;
    }
    setActive((prev) => Math.max(0, Math.min(normalizedOptions.length - 1, prev)));
  }, [normalizedOptions.length]);

  useEffect(() => {
    if (!value) return;
    const idx = normalizedOptions.findIndex((o) => o.id === value);
    if (idx >= 0) setActive(idx);
  }, [normalizedOptions, value]);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<ClothRenderer | null | false>(null);
  const simRef = useRef<{ finish: () => void } | null>(null);
  const typeahead = useRef({ q: "", t: 0 });
  const reduced = usePrefersReducedMotion();

  const isOpen = phase !== "closed";
  const expanded = isOpen && phase !== "closing";
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  useEffect(() => {
    onOpenChangeRef.current?.(expanded);
  }, [expanded]);
  const open = useCallback(() => {
    if (normalizedOptions.length === 0) return;
    setPhase("opening");
  }, [normalizedOptions.length]);
  const close = useCallback(() => setPhase((p) => (p === "closed" ? p : "closing")), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      rendererRef.current = false;
      hideCanvas(canvas);
      simRef.current?.finish();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    return () => canvas.removeEventListener("webglcontextlost", onContextLost);
  }, []);

  /* ---------------- cloth driver ---------------- */
  const runCloth = useCallback(
    (mode: "open" | "close", onDone: () => void) => {
      const panel = panelRef.current,
        list = listRef.current,
        canvas = canvasRef.current;
      if (!panel || !list || !canvas || reduced) {
        onDone();
        return () => {};
      }

      if (rendererRef.current === null) {
        try {
          rendererRef.current = new ClothRenderer(canvas);
        } catch {
          rendererRef.current = false;
        }
      }
      const renderer = rendererRef.current;
      if (!renderer) {
        onDone();
        return () => {};
      }

      const W = panel.offsetWidth,
        H = panel.offsetHeight;
      if (W <= 0 || H <= 0) {
        onDone();
        return () => {};
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cols = 22;
      const rows = Math.max(8, Math.round(H / (W / (cols - 1))) + 1);
      const cloth = new Cloth(W, H, cols, rows);
      const cssW = W + SIDE * 2,
        cssH = H + BOTTOM;
      const draw = (alpha: number) =>
        renderer.render(cloth, { offsetX: SIDE, offsetY: 0, alpha, cssW, cssH });

      try {
        renderer.setTexture(paintPanel(panel, list, Math.max(2, dpr)));
        renderer.setMesh(cloth);
        canvas.style.left = `${panel.offsetLeft - SIDE}px`;
        canvas.style.top = `${panel.offsetTop}px`;
        renderer.resize(cssW, cssH, dpr);
        if (mode === "open") cloth.initOpen(Math.random() < 0.5 ? -1 : 1);
        else cloth.initClose();
        draw(1);
        canvas.style.visibility = "visible";
      } catch {
        hideCanvas(canvas);
        if (mode === "open") panel.dataset.phase = "open";
        onDone();
        return () => {};
      }

      let lastPt: { x: number; y: number; t: number } | null = null;
      const onMove = (e: PointerEvent) => {
        if (mode !== "open") return;
        const r = canvas.getBoundingClientRect();
        const x = e.clientX - r.left - SIDE,
          y = e.clientY - r.top,
          t = performance.now();
        if (lastPt) {
          const dt = Math.max(1, t - lastPt.t) / 1000;
          cloth.pointer = {
            x,
            y,
            vx: (x - lastPt.x) / dt,
            vy: (y - lastPt.y) / dt,
            active: true,
          };
        }
        lastPt = { x, y, t };
      };
      window.addEventListener("pointermove", onMove);

      let t = 0,
        acc = 0,
        last = performance.now(),
        raf = 0,
        done = false;
      const cleanup = () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("pointermove", onMove);
        hideCanvas(canvas);
      };
      const finish = () => {
        if (done) return;
        done = true;
        if (mode === "open") panel.dataset.phase = "open";
        cleanup();
        onDone();
      };

      const frame = (now: number) => {
        acc += Math.min((now - last) / 1000, 0.1);
        last = now;
        while (acc >= STEP) {
          acc -= STEP;
          t += STEP;
          if (mode === "open")
            cloth.settle = t < 0.38 ? 0 : Math.min(0.16, (t - 0.38) * 0.45);
          cloth.step(STEP);
          cloth.pointer.vx *= 0.9;
          cloth.pointer.vy *= 0.9;
        }
        if (mode === "open") {
          draw(1);
          if ((t > 0.55 && cloth.maxError() < 0.4) || t > 1.1) return finish();
        } else {
          draw(1 - smoothstep(0.06, 0.3, t));
          if (t > 0.32) return finish();
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);

      simRef.current = { finish };
      return () => {
        done = true;
        cleanup();
        simRef.current = null;
      };
    },
    [reduced],
  );

  /* ---------------- grab & stretch ---------------- */
  const grabbingRef = useRef(false);
  const suppressClick = useRef(false);

  const startGrab = useCallback((sx: number, sy: number) => {
    const panel = panelRef.current,
      list = listRef.current,
      canvas = canvasRef.current;
    if (!panel || !list || !canvas) return null;
    if (rendererRef.current === null) {
      try {
        rendererRef.current = new ClothRenderer(canvas);
      } catch {
        rendererRef.current = false;
      }
    }
    const renderer = rendererRef.current;
    if (!renderer) return null;

    const W = panel.offsetWidth,
      H = panel.offsetHeight;
    if (W <= 0 || H <= 0) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cols = 22;
    const rows = Math.max(8, Math.round(H / (W / (cols - 1))) + 1);
    const cloth = new Cloth(W, H, cols, rows);
    const cssW = W + GRAB_SIDE * 2,
      cssH = H + GRAB_TOP + GRAB_BOTTOM;
    const draw = () =>
      renderer.render(cloth, { offsetX: GRAB_SIDE, offsetY: GRAB_TOP, alpha: 1, cssW, cssH });
    const pr = panel.getBoundingClientRect();
    const ax = sx - pr.left,
      ay = sy - pr.top;

    try {
      renderer.setTexture(paintPanel(panel, list, Math.max(2, dpr)));
      renderer.setMesh(cloth);
      cloth.gravity = 0;
      cloth.settle = 0.018;
      cloth.stiffness = GRAB_STIFFNESS;
      cloth.iterations = 8;
      canvas.style.left = `${panel.offsetLeft - GRAB_SIDE}px`;
      canvas.style.top = `${panel.offsetTop - GRAB_TOP}px`;
      renderer.resize(cssW, cssH, dpr);
      cloth.startGrab(ax, ay);
      draw();
    } catch {
      hideCanvas(canvas);
      return null;
    }
    canvas.style.visibility = "visible";
    panel.dataset.phase = "grab";
    rootRef.current?.setAttribute("data-grabbing", "true");
    grabbingRef.current = true;

    let released = false,
      rt = 0,
      acc = 0,
      last = performance.now(),
      raf = 0,
      done = false;
    const finish = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      panel.dataset.phase = "open";
      hideCanvas(canvas);
      rootRef.current?.removeAttribute("data-grabbing");
      grabbingRef.current = false;
      if (simRef.current === session) simRef.current = null;
    };
    const frame = (now: number) => {
      acc += Math.min((now - last) / 1000, 0.1);
      last = now;
      while (acc >= STEP) {
        acc -= STEP;
        if (released) {
          rt += STEP;
          cloth.stiffness = Math.min(1, cloth.stiffness + STEP * 8);
          cloth.settle = RELEASE_SPRING;
          cloth.damping = RELEASE_DAMPING;
        }
        cloth.step(STEP);
      }
      draw();
      if (released && ((rt > 0.5 && cloth.maxError() < 0.5) || rt > 2.4)) return finish();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const session = {
      move(cx: number, cy: number) {
        const dx = cx - sx,
          dy = cy - sy,
          d = Math.hypot(dx, dy);
        const k = d > 0 ? (PULL_LIMIT * (1 - Math.exp(-d / PULL_LIMIT))) / d : 0;
        cloth.moveGrab(ax + dx * k, ay + dy * k);
      },
      release() {
        if (released) return;
        released = true;
        cloth.endGrab();
      },
      finish,
    };
    simRef.current = session;
    return session;
  }, []);

  const onPanelPointerDown = (e: React.PointerEvent) => {
    simRef.current?.finish();
    if (phase !== "open" || e.button !== 0 || reduced || grabbingRef.current) return;
    const sx = e.clientX,
      sy = e.clientY,
      pointerId = e.pointerId,
      touch = e.pointerType === "touch";
    let session: ReturnType<typeof startGrab> = null;

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!session) {
        const dx = ev.clientX - sx,
          dy = ev.clientY - sy;
        if (Math.hypot(dx, dy) < DRAG_SLOP) return;
        if (touch && Math.abs(dy) > Math.abs(dx)) return stop();
        session = startGrab(sx, sy);
        if (!session) return stop();
        suppressClick.current = true;
      }
      ev.preventDefault();
      session.move(ev.clientX, ev.clientY);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      stop();
      session?.release();
      if (session)
        setTimeout(() => {
          suppressClick.current = false;
        }, 0);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  useLayoutEffect(() => {
    if (phase === "opening") {
      const list = listRef.current;
      const sel =
        list?.querySelector<HTMLElement>('[aria-selected="true"]') ??
        list?.querySelector<HTMLElement>('[role="option"]');
      if (list && sel) list.scrollTop = Math.max(0, sel.offsetTop - sel.offsetHeight - 6);
      list?.focus({ preventScroll: true });
      return runCloth("open", () => setPhase("open"));
    }
    if (phase === "closing") {
      return runCloth("close", () => setPhase("closed"));
    }
  }, [phase, runCloth]);

  /* ---------------- outside click ---------------- */
  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [isOpen, close]);

  /* ---------------- interaction ---------------- */
  const select = (i: number) => {
    const opt = normalizedOptions[i];
    if (!opt) return;
    if (!isControlled) setInternalValue(opt.id);
    setActive(i);
    onSelectionChange?.(opt.id);
    onChange?.(opt.id);
    close();
    triggerRef.current?.focus({ preventScroll: true });
  };

  const moveActive = (i: number) => {
    if (normalizedOptions.length === 0) return;
    const next = Math.max(0, Math.min(normalizedOptions.length - 1, i));
    setActive(next);
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector<HTMLElement>(`[data-index="${next}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
  };

  const onTriggerKey = (e: React.KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      if (!isOpen || phase === "closing") open();
    }
  };

  const onListKey = (e: React.KeyboardEvent) => {
    simRef.current?.finish();
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        moveActive(active + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveActive(active - 1);
        break;
      case "Home":
        e.preventDefault();
        moveActive(0);
        break;
      case "End":
        e.preventDefault();
        moveActive(normalizedOptions.length - 1);
        break;
      case "PageDown":
        e.preventDefault();
        moveActive(active + 5);
        break;
      case "PageUp":
        e.preventDefault();
        moveActive(active - 5);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        select(active);
        break;
      case "Escape":
        e.preventDefault();
        close();
        triggerRef.current?.focus({ preventScroll: true });
        break;
      case "Tab":
        close();
        break;
      default:
        if (e.key.length === 1 && /\S/.test(e.key) && normalizedOptions.length > 0) {
          const now = performance.now();
          const ta = typeahead.current;
          ta.q = now - ta.t > 600 ? e.key.toLowerCase() : ta.q + e.key.toLowerCase();
          ta.t = now;
          const start = ta.q.length === 1 ? active + 1 : active;
          for (let k = 0; k < normalizedOptions.length; k++) {
            const i = (start + k) % normalizedOptions.length;
            if (normalizedOptions[i].label.toLowerCase().startsWith(ta.q)) {
              moveActive(i);
              break;
            }
          }
        }
    }
  };

  const listId = `${id}-list`;
  const labelId = `${id}-label`;
  const optId = (i: number) => `${id}-opt-${i}`;

  return (
    <div
      ref={rootRef}
      className={cx("pcloth", className)}
      data-size={size}
      data-align={align}
      data-theme={theme}
    >
      {label ? (
        <span id={labelId} className="pcloth__label">
          {label}
        </span>
      ) : null}
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-label={label ? undefined : ariaLabel}
        aria-labelledby={label ? labelId : undefined}
        onClick={() => (expanded ? close() : open())}
        onKeyDown={onTriggerKey}
        className={cx("pcloth__trigger", triggerClassName)}
      >
        <span className="pcloth__trigger-main">
          <span className={selectedOption ? "pcloth__value" : "pcloth__placeholder"}>
            {selectedOption?.label ?? placeholder}
          </span>
        </span>
        <motion.svg
          width={size === "sm" ? "14" : "16"}
          height={size === "sm" ? "14" : "16"}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="pcloth__chev"
          animate={{ rotate: expanded ? 180 : 0 }}
          transition={{ type: "spring", stiffness: 420, damping: 26 }}
          aria-hidden
        >
          <path d="m6 9 6 6 6-6" />
        </motion.svg>
      </button>

      {isOpen && (
        <div
          ref={panelRef}
          className="pcloth__panel"
          data-phase={phase}
          onPointerDown={onPanelPointerDown}
        >
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={label ?? ariaLabel ?? placeholder}
            aria-activedescendant={normalizedOptions[active] ? optId(active) : undefined}
            onKeyDown={onListKey}
            className="pcloth__list"
          >
            {normalizedOptions.map((o, i) => (
              <div
                key={o.id}
                id={optId(i)}
                role="option"
                data-index={i}
                aria-selected={o.id === value}
                data-active={i === active}
                onPointerMove={() => !grabbingRef.current && active !== i && setActive(i)}
                onClick={() => !suppressClick.current && select(i)}
                className="pcloth__option"
              >
                <span className="pcloth__option-main">
                  <span data-label>{o.label}</span>
                </span>
                {o.id === value && (
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden
                  >
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <canvas ref={canvasRef} className="pcloth__cloth" aria-hidden />
    </div>
  );
}
