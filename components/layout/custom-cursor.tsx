"use client";

import { useEffect, useRef } from "react";

const DOT_SIZE = 4;
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";
const FRAME_MS = 1000 / 60;
const INK_DARK = "#3b2821";
const INK_LIGHT = "#fff7e6";
const INTERACTIVE = 'a, button, [role="button"], summary, label[for]';
const MAGNET_LIMIT = 140;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const RING_SIZE = 30;
const TEXT_FIELD =
  'input:not([type="button"], [type="checkbox"], [type="radio"], [type="range"], [type="submit"]), textarea, select, [contenteditable="true"]';

interface Ring {
  h: number;
  opacity: number;
  scale: number;
  w: number;
  x: number;
  y: number;
}

// Computed backgrounds arrive as rgb(), color(srgb) or oklab/oklch; null means transparent or unreadable.
function isLight(color: string): boolean | null {
  const values = color.match(/-?[\d.]+/g)?.map(Number);
  if (!values || values.length < 3) return null;
  if ((values[3] ?? 1) < 0.5) return null;
  const [first = 0, second = 0, third = 0] = values;
  if (color.startsWith("oklab") || color.startsWith("oklch")) return first > 0.75;
  const scale = color.startsWith("rgb") ? 255 : 1;
  return (0.2126 * first + 0.7152 * second + 0.0722 * third) / scale > 0.6;
}

/** Replaces the pointer on mouse and trackpad screens with a dot and a trailing ring that wraps small links and buttons. */
export function CustomCursor() {
  const ringRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ringElement = ringRef.current;
    const dotElement = dotRef.current;
    if (!ringElement || !dotElement) return;
    if (!matchMedia(FINE_POINTER_QUERY).matches || matchMedia(REDUCED_MOTION_QUERY).matches) return;

    const root = document.documentElement;
    root.dataset.customCursor = "";
    ringElement.style.display = "block";
    dotElement.style.display = "block";

    const pointer = { x: -100, y: -100 };
    const ring: Ring = { h: RING_SIZE, opacity: 0, scale: 1, w: RING_SIZE, x: -100, y: -100 };
    const tones = new WeakMap<Element, string>();
    let frame = 0;
    let hovering = false;
    let lastTime = 0;
    let magnet: Element | null = null;
    let pressed = false;
    let present = false;
    let typing = false;

    // The ring takes espresso over light backgrounds and cream over everything else.
    const toneOf = (element: Element) => {
      const cached = tones.get(element);
      if (cached) return cached;
      let tone = INK_LIGHT;
      for (let node: Element | null = element; node; node = node.parentElement) {
        const light = isLight(getComputedStyle(node).backgroundColor);
        if (light === null) continue;
        tone = light ? INK_DARK : INK_LIGHT;
        break;
      }
      tones.set(element, tone);
      return tone;
    };

    // Stretched links report their own small box, so the ring only follows a target the pointer is actually over.
    const aim = (target: Element | null) => {
      typing = Boolean(target?.closest(TEXT_FIELD));
      const interactive = target?.closest(INTERACTIVE) ?? null;
      const box = interactive?.getBoundingClientRect();
      const over =
        box &&
        pointer.x >= box.left - 8 &&
        pointer.x <= box.right + 8 &&
        pointer.y >= box.top - 8 &&
        pointer.y <= box.bottom + 8;
      hovering = Boolean(interactive);
      magnet = over && box && Math.max(box.width, box.height) <= MAGNET_LIMIT ? interactive : null;
      const tone = target ? toneOf(target) : INK_LIGHT;
      ringElement.style.color = tone;
      dotElement.style.color = tone;
    };

    const wake = () => {
      if (frame) return;
      lastTime = 0;
      frame = requestAnimationFrame(tick);
    };

    const move = (event: MouseEvent) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      if (!present) {
        present = true;
        ring.x = pointer.x;
        ring.y = pointer.y;
      }
      aim(event.target instanceof Element ? event.target : null);
      wake();
    };
    const leave = (event: MouseEvent) => {
      if (event.relatedTarget) return;
      present = false;
      wake();
    };
    const press = () => {
      pressed = true;
      wake();
    };
    const release = () => {
      pressed = false;
      wake();
    };
    const scroll = () => {
      if (!present) return;
      aim(document.elementFromPoint(pointer.x, pointer.y));
      wake();
    };

    const tick = (time: number) => {
      const frames = (lastTime ? Math.min(time - lastTime, 100) : FRAME_MS) / FRAME_MS;
      lastTime = time;
      const ease = (current: number, target: number, rate: number) =>
        current + (target - current) * (1 - (1 - rate) ** frames);

      let x = pointer.x;
      let y = pointer.y;
      let w = hovering ? RING_SIZE * 1.5 : RING_SIZE;
      let h = w;
      let opacity = hovering ? 0.4 : 0.2;
      if (magnet) {
        const box = magnet.getBoundingClientRect();
        x = box.left + box.width / 2;
        y = box.top + box.height / 2;
        w = Math.max(box.width, box.height) + 16;
        h = w;
      }
      if (pressed) opacity = 0.7;
      const visible = present && !typing;
      if (!visible) opacity = 0;

      const follow = magnet ? 0.3 : 0.12;
      const grow = magnet ? 0.45 : 0.22;
      ring.x = ease(ring.x, x, follow);
      ring.y = ease(ring.y, y, follow);
      ring.w = ease(ring.w, w, grow);
      ring.h = ease(ring.h, h, grow);
      ring.opacity = ease(ring.opacity, opacity, 0.22);
      ring.scale = ease(ring.scale, pressed ? 0.93 : magnet ? 1.05 : 1, 0.3);

      ringElement.style.width = `${ring.w}px`;
      ringElement.style.height = `${ring.h}px`;
      ringElement.style.opacity = `${ring.opacity}`;
      ringElement.style.transform = `translate3d(${ring.x - ring.w / 2}px, ${ring.y - ring.h / 2}px, 0) scale(${ring.scale})`;
      dotElement.style.opacity = visible ? "0.9" : "0";
      dotElement.style.transform = `translate3d(${pointer.x - DOT_SIZE / 2}px, ${pointer.y - DOT_SIZE / 2}px, 0)`;

      const settled =
        Math.abs(ring.x - x) < 0.1 &&
        Math.abs(ring.y - y) < 0.1 &&
        Math.abs(ring.w - w) < 0.1 &&
        Math.abs(ring.opacity - opacity) < 0.005 &&
        Math.abs(ring.scale - (pressed ? 0.93 : magnet ? 1.05 : 1)) < 0.001;
      frame = settled ? 0 : requestAnimationFrame(tick);
    };

    window.addEventListener("mousemove", move, { passive: true });
    window.addEventListener("mousedown", press);
    window.addEventListener("mouseup", release);
    document.addEventListener("mouseout", leave);
    window.addEventListener("scroll", scroll, { passive: true });

    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mousedown", press);
      window.removeEventListener("mouseup", release);
      document.removeEventListener("mouseout", leave);
      window.removeEventListener("scroll", scroll);
      cancelAnimationFrame(frame);
      delete root.dataset.customCursor;
      ringElement.style.display = "";
      dotElement.style.display = "";
    };
  }, []);

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed top-0 left-0 z-9999 hidden rounded-full border border-current will-change-transform"
        ref={ringRef}
      />
      <div
        aria-hidden
        className="pointer-events-none fixed top-0 left-0 z-9999 hidden size-1 rounded-full bg-current shadow-[0_0_0_2px_color-mix(in_srgb,currentColor_25%,transparent)] will-change-transform"
        ref={dotRef}
      />
    </>
  );
}
