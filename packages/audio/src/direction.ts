/**
 * Direction of the buzz for the visual indicator ring (MVP-A11Y-02): where the fly is relative to
 * the way the listener faces, for players who cannot hear it. Convention of the sim: yaw 0 faces
 * -Z and positive yaw turns toward +X (see rotateYaw in @hvf/hands).
 */
export interface Listener {
  readonly x: number;
  readonly z: number;
  /** Facing, radians. */
  readonly yaw: number;
}

export interface BuzzDirection {
  /** Radians in (-PI, PI]: 0 straight ahead, positive to the right, +-PI behind. */
  readonly angle: number;
  /** Horizontal distance, metres. */
  readonly distance: number;
}

export function buzzDirection(listener: Listener, sx: number, sz: number): BuzzDirection {
  const dx = sx - listener.x;
  const dz = sz - listener.z;
  const s = Math.sin(listener.yaw);
  const c = Math.cos(listener.yaw);
  // forward = (s, -c), right = (c, s)
  const ahead = dx * s - dz * c;
  const right = dx * c + dz * s;
  return { angle: Math.atan2(right, ahead), distance: Math.sqrt(dx * dx + dz * dz) };
}

/** Which of `slots` equal segments of the ring (slot 0 centred on straight ahead) shows the buzz. */
export function ringSlot(angle: number, slots: number): number {
  const step = (2 * Math.PI) / slots;
  const i = Math.round(angle / step);
  return ((i % slots) + slots) % slots;
}

/** Angle of a ring slot's centre, radians in (-PI, PI]. */
export function ringSlotAngle(slot: number, slots: number): number {
  const a = (slot * 2 * Math.PI) / slots;
  return a > Math.PI ? a - 2 * Math.PI : a;
}
