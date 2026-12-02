"use client";

import { useEffect } from "react";

const FADE_ID = "aos-fade";
const FADE_UP: Keyframe[] = [{ opacity: 0, translate: "0 1.25rem" }, { opacity: 1 }];
// Matches the stylesheet; a lone wrapper, such as a policy body's div or a form, passes the marker to its children.
const MARKED =
  '[data-aos="fade-up"], [data-aos-children="fade-up"] > :not(:only-child), [data-aos-children="fade-up"] > :only-child > *';
const STAGGER_LIMIT = 6;
const STAGGER_MS = 120;
const TIMING = { duration: 900, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" } as const;

/** Fades `data-aos="fade-up"` elements, and the children of `data-aos-children="fade-up"`, up each time they scroll into view from below, staggering those that enter together. */
export function AnimateOnScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // Script animations outrank the stylesheet's fallback, which restarts when streamed content moves into place.
    const holds = new Map<Element, Animation>();
    const seen = new WeakSet<Element>();
    const shown = new WeakSet<Element>();
    const hide = (element: Element) => {
      holds.set(element, element.animate([{ opacity: 0 }], { fill: "forwards" }));
      for (const animation of element.getAnimations()) {
        if (animation.id === FADE_ID) animation.cancel();
      }
    };

    const view = new IntersectionObserver(
      (entries) => {
        const entering = entries
          .filter((entry) => entry.isIntersecting && !shown.has(entry.target))
          .map((entry) => entry.target)
          .toSorted((a, b) =>
            a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
          );
        for (const [index, element] of entering.entries()) {
          shown.add(element);
          holds.get(element)?.cancel();
          holds.delete(element);
          element.animate(FADE_UP, {
            ...TIMING,
            delay: Math.min(index, STAGGER_LIMIT) * STAGGER_MS,
            id: FADE_ID,
          });
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );

    // Text that drops fully below the screen, as when scrolling back up, hides again to replay on the way down.
    const away = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const below = entry.boundingClientRect.top >= (entry.rootBounds?.bottom ?? innerHeight);
        if (entry.isIntersecting || !below || !shown.has(entry.target)) continue;
        shown.delete(entry.target);
        hide(entry.target);
      }
    });

    // Animations rather than attributes hold the state, so sections still hydrating never mismatch.
    const scan = () => {
      for (const element of document.querySelectorAll(MARKED)) {
        if (seen.has(element)) continue;
        seen.add(element);
        const fading = element.getAnimations().some((animation) => animation.id === FADE_ID);
        if (fading || getComputedStyle(element).opacity !== "0") shown.add(element);
        else hide(element);
        view.observe(element);
        away.observe(element);
      }
    };

    // Client navigations, streamed sections and Load more add text after the first scan.
    let frame = 0;
    const mutations = new MutationObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        scan();
      });
    });
    scan();
    mutations.observe(document.body, { childList: true, subtree: true });

    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      view.disconnect();
      away.disconnect();
      for (const hold of holds.values()) hold.cancel();
    };
  }, []);

  return null;
}
