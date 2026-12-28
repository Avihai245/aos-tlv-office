"use client";

import { useEffect } from "react";

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Motion of the meeting-room page. Without it (no JavaScript, reduced motion, or motion switched off in the accessibility panel)
 * everything is simply visible and the photos stay a plain gallery, so the page never depends on it.
 *
 * - [data-rv] elements rise into place the first time they come into view.
 * - [data-story] pins its stage and moves through the photos as the visitor scrolls.
 * - [data-hero] drifts and fades while it leaves the screen.
 */
export function LpMotion() {
  useEffect(() => {
    const root = document.documentElement;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let stop: (() => void) | null = null;

    const start = () => {
      root.classList.add("lp-live");
      const io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
      );
      document.querySelectorAll("[data-rv]").forEach((el) => io.observe(el));

      const hero = document.querySelector<HTMLElement>("[data-hero]");
      const story = document.querySelector<HTMLElement>("[data-story]");
      const stage = story?.firstElementChild as HTMLElement | null;
      const shots = Array.from(story?.querySelectorAll<HTMLElement>("figure") ?? []);
      const ticks = Array.from(story?.querySelectorAll<HTMLElement>(".lp-ticks i") ?? []);
      let raf = 0;
      const draw = () => {
        raf = 0;
        const vh = window.innerHeight;
        if (hero) {
          const h = clamp(window.scrollY / (hero.offsetHeight || 1));
          hero.style.transform = `translate3d(0, ${h * 70}px, 0)`;
          hero.style.opacity = String(1 - clamp(h * 1.5 - 0.35));
        }
        if (!story || !stage || !shots.length) return;
        const box = story.getBoundingClientRect();
        if (box.top > vh || box.bottom < 0) return;
        // The framed photo opens up to the full screen while the stage arrives.
        const open = clamp(1 - box.top / vh);
        stage.style.clipPath = `inset(${(1 - open) * 9}% ${(1 - open) * 7}% round ${(1 - open) * 28}px)`;
        const at = clamp(-box.top / (box.height - vh || 1)) * shots.length;
        shots.forEach((el, i) => {
          const local = at - i;
          const shown = i === 0 ? 1 : clamp((local + 0.12) / 0.3);
          el.style.opacity = String(shown);
          (el.firstElementChild as HTMLElement).style.transform = `scale(${1.14 - 0.14 * clamp((local + 0.2) / 1.2)})`;
          const cap = el.lastElementChild as HTMLElement;
          const enter = i === 0 ? clamp((open - 0.6) / 0.35) : clamp((local - 0.02) / 0.2);
          const leave = i === shots.length - 1 ? 0 : clamp((local - 0.84) / 0.12);
          cap.style.opacity = String(enter * (1 - leave));
          cap.style.transform = `translate3d(0, ${(1 - enter) * 34 - leave * 24}px, 0)`;
          if (ticks[i]) ticks[i].style.transform = `scaleX(${clamp(local)})`;
        });
      };
      const queue = () => {
        if (!raf) raf = requestAnimationFrame(draw);
      };
      draw();
      window.addEventListener("scroll", queue, { passive: true });
      window.addEventListener("resize", queue);
      stop = () => {
        io.disconnect();
        cancelAnimationFrame(raf);
        window.removeEventListener("scroll", queue);
        window.removeEventListener("resize", queue);
        root.classList.remove("lp-live");
        const touched = [hero, stage, ...ticks, ...shots.flatMap((s) => [s, s.firstElementChild, s.lastElementChild])] as (HTMLElement | null)[];
        touched.forEach((el) => {
          if (!el) return;
          el.style.removeProperty("transform");
          el.style.removeProperty("opacity");
          el.style.removeProperty("clip-path");
        });
        stop = null;
      };
    };

    const sync = () => {
      const allowed = !reduced.matches && !root.hasAttribute("data-a11y-motion");
      if (allowed && !stop) start();
      else if (!allowed && stop) stop();
    };
    sync();
    reduced.addEventListener("change", sync);
    const mo = new MutationObserver(sync);
    mo.observe(root, { attributes: true, attributeFilter: ["data-a11y-motion"] });
    return () => {
      reduced.removeEventListener("change", sync);
      mo.disconnect();
      stop?.();
    };
  }, []);
  return null;
}
