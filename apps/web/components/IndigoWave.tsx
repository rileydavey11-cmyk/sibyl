"use client";

import { useEffect, useRef } from "react";

type Curve = [number, number, number, number, number, number];

// Sample the same folds with wider, overlapping strokes. Reuse their
// opacity profile and gradients for the entire animation.
const samples = Array.from({ length: 64 }, (_, i) => {
  const f = i / 64;
  const alpha = (0.015 + 0.35 * (1 - f) ** 3 + 0.03 * Math.sin(Math.PI * f) ** 2) * (1 - f);
  return { f, alpha };
});

function gradient(context: CanvasRenderingContext2D, colours: string[]) {
  const fill = context.createLinearGradient(0, 0, 390, 0);
  colours.forEach((colour, i) => fill.addColorStop(i / (colours.length - 1), colour));
  return fill;
}

// The two moving edges of each fold use the 390px Indigo design coordinates.
function draw(context: CanvasRenderingContext2D, phase: number, front: CanvasGradient, back: CanvasGradient) {
  const m = Math.sin(phase);
  const n = Math.cos(phase);
  const k = Math.sin(phase + 0.72);
  context.clearRect(0, 0, 390, 300);
  function fold(edge: Curve, hem: Curve, fill: CanvasGradient, strength: number) {
    context.strokeStyle = fill;
    context.lineWidth = 4.2;
    for (const { f, alpha } of samples) {
      const at = (j: number) => edge[j]! + (hem[j]! - edge[j]!) * f;
      context.globalAlpha = strength * alpha;
      context.beginPath();
      context.moveTo(-15, at(0));
      context.bezierCurveTo(at(1), at(2), at(3), at(4), 405, at(5));
      context.stroke();
    }
  }
  fold(
    [91 + 20 * m, 120, 244 + 14 * n, 292, 233 - 30 * m, 70 + 13 * k],
    [213 + 12 * n, 113, 310 + 10 * m, 293, 123 + 16 * n, 226 - 13 * m],
    front,
    0.69
  );
  fold(
    [180 - 20 * n, 150, 95 + 25 * m, 215, 296 - 14 * n, 150 + 19 * m],
    [235 + 16 * k, 120, 102 + 27 * m, 265, 330 + 14 * k, 230 + 20 * n],
    back,
    0.4
  );
}

export function IndigoWave({ active }: { active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !active) return;
    const front = gradient(context, ["#363aae", "#6971d5", "#babbee", "#5c64d2", "#3835ad"]);
    const back = gradient(context, ["#6c79d8", "#919ae0", "#e0e2fe", "#9995de", "#6357ba"]);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let elapsed = 0;
    let last = 0;
    let visible = false;
    const render = () => draw(context, (elapsed * Math.PI * 2) / 24000, front, back);
    function tick(now: number) {
      if (now - last >= 63) {
        if (last) elapsed = (elapsed + Math.min(now - last, 100)) % 24000;
        last = now;
        render();
      }
      frame = requestAnimationFrame(tick);
    }
    function update() {
      cancelAnimationFrame(frame);
      last = 0;
      if (visible && !document.hidden && !reduce.matches && !document.querySelector("dialog[open]")) frame = requestAnimationFrame(tick);
    }
    const resize = new ResizeObserver(() => {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.min(1920, Math.round(canvas.clientWidth * scale));
      const height = Math.round(canvas.clientHeight * scale);
      if (!width || !height) return;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      context.setTransform(canvas.width / 390, 0, 0, canvas.height / 300, 0, 0);
      render();
    });
    const watch = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      update();
    });
    resize.observe(canvas);
    watch.observe(canvas);
    reduce.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    document.addEventListener("toggle", update, true);
    return () => {
      resize.disconnect();
      watch.disconnect();
      cancelAnimationFrame(frame);
      reduce.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
      document.removeEventListener("toggle", update, true);
    };
  }, [active]);
  return <canvas className="indigoWave" ref={ref} aria-hidden="true" />;
}
