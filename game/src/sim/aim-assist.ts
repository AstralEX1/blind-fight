const DEG = Math.PI / 180;

export const AIM_ASSIST = {
  cone: 10 * DEG,
  maxPull: 2 * DEG,
  taper: 2 * DEG,
} as const;

export function canApplyTrackpadAssist(enabled: boolean, touchAimActive: boolean): boolean {
  return enabled && !touchAimActive;
}

export function shouldSuppressTouchPointer(isTouchDevice: boolean, pointerWasTouch: boolean): boolean {
  return isTouchDevice && pointerWasTouch;
}

export function inputPointerSource(isTouchDevice: boolean, touchAimActive: boolean, hasMousePointer: boolean): 'active' | 'mouse' {
  return isTouchDevice && !touchAimActive && hasMousePointer ? 'mouse' : 'active';
}

export function pointerAimAngle(originX: number, originY: number, pointerX: number, pointerY: number): number {
  return Math.atan2(pointerY - originY, pointerX - originX);
}

function shortestDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

export function softAimAngle(rawAim: number, targetAim: number): number {
  if (!Number.isFinite(rawAim) || !Number.isFinite(targetAim)) return rawAim;
  const delta = shortestDelta(rawAim, targetAim);
  const error = Math.abs(delta);
  if (error >= AIM_ASSIST.cone) return rawAim;
  const fade = Math.min(1, (AIM_ASSIST.cone - error) / AIM_ASSIST.taper);
  const pull = Math.min(error, AIM_ASSIST.maxPull) * fade;
  return rawAim + Math.sign(delta) * pull;
}
