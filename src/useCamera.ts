import { useCallback, useEffect, useRef } from "react";

/**
 * rAF-driven smooth camera for an SVG <g> element.
 * Camera state lives entirely in refs — no React re-renders on every frame.
 * The SVG group transform is written directly to the DOM for 60 fps smoothness.
 *
 * Coordinate space: the SVG viewBox is 0 0 1000 1000.
 * Camera (cx, cy) is the world-space point that maps to the SVG centre.
 * zoom is a scale factor applied around the SVG centre.
 */
export function useSmoothCamera() {
  // Internal ref that holds the actual SVG <g> element.
  // We expose a callback ref so the transform is applied the instant the
  // element mounts — even if that happens after the initial effect runs.
  const groupEl = useRef<SVGGElement | null>(null);

  // current (interpolated) and target state
  // x/y are in world-space coordinates (origin = graph centre).
  const cur = useRef({ x: 0, y: 0, z: 1 });
  const tgt = useRef({ x: 0, y: 0, z: 1 });
  const rafId = useRef(0);

  const applyTransform = useCallback(() => {
    const g = groupEl.current;
    if (!g) return;
    const { x, y, z } = cur.current;
    // Use the real window half-dimensions as the pivot so the graph centre
    // always maps to the physical screen centre regardless of aspect ratio.
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    g.setAttribute(
      "transform",
      `translate(${cx},${cy}) scale(${z}) translate(${-cx - x},${-cy - y})`
    );
  }, []);

  // Callback ref — fires immediately when the <g> is added to the DOM,
  // even if the SVG only renders after a loading gate.
  const groupRef = useCallback(
    (el: SVGGElement | null) => {
      groupEl.current = el;
      if (el) applyTransform(); // apply initial transform right away
    },
    [applyTransform]
  );

  const tick = useCallback(() => {
    const c = cur.current, t = tgt.current;
    const L = (a: number, b: number) => a + (b - a) * 0.055; // slow, smooth easing
    c.x = L(c.x, t.x);
    c.y = L(c.y, t.y);
    c.z = L(c.z, t.z);
    applyTransform();
    const settled =
      Math.abs(c.x - t.x) < 0.05 &&
      Math.abs(c.y - t.y) < 0.05 &&
      Math.abs(c.z - t.z) < 0.001;
    if (!settled) {
      rafId.current = requestAnimationFrame(tick);
    } else {
      c.x = t.x; c.y = t.y; c.z = t.z;
      applyTransform();
    }
  }, [applyTransform]);

  /** Animate camera to world point (wx, wy) at zoom level z. */
  const moveTo = useCallback(
    (wx: number, wy: number, z: number) => {
      tgt.current = { x: wx, y: wy, z: Math.max(0.3, Math.min(5, z)) };
      cancelAnimationFrame(rafId.current);
      rafId.current = requestAnimationFrame(tick);
    },
    [tick]
  );

  /** Instant pan by (dx, dy) world units — used during drag. */
  const panBy = useCallback(
    (dx: number, dy: number) => {
      tgt.current.x -= dx;
      tgt.current.y -= dy;
      cur.current.x -= dx;
      cur.current.y -= dy;
      applyTransform();
    },
    [applyTransform]
  );

  /** Zoom by a multiplier around the current target. */
  const zoomBy = useCallback(
    (factor: number) => {
      tgt.current.z = Math.max(0.3, Math.min(5, tgt.current.z * factor));
      cancelAnimationFrame(rafId.current);
      rafId.current = requestAnimationFrame(tick);
    },
    [tick]
  );

  const getZ = useCallback(() => tgt.current.z, []);

  useEffect(() => {
    applyTransform();
    return () => cancelAnimationFrame(rafId.current);
  }, [applyTransform]);

  return { groupRef, moveTo, panBy, zoomBy, getZ };
}
