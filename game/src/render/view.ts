// Render scale: the canvas is 1920x1080 and shows the 1280x720 sim world through camera zoom = VIEW_SCALE.
// Sim and level data stay in 1280x720 world units.
export const VIEW_SCALE = 1.5;

/** object-fit: cover discards part of one axis. Move that window only when a
 * fighter approaches an edge. If they split too far, keep the local one in view. */
export function cropFocus(size: number, visible: number, own: number, other: number, margin: number): number {
  const travel = size - visible;
  if (travel < 1) return .5;
  const near = Math.min(own, other) - margin;
  const far = Math.max(own, other) + margin;
  const origin = far - near <= visible ? Math.max(far - visible, Math.min(travel / 2, near))
    : own < other ? near : far - visible;
  return Math.max(0, Math.min(1, origin / travel));
}
