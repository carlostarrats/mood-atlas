import * as THREE from 'three';

/**
 * Cursor wake for point clouds, modelled on the starfield at charlespatterson.co.
 *
 * Every particle rests on a damped spring in screen space. A moving cursor
 * pushes particles away from the path it swept this frame and drags them along
 * its direction of travel; particles it passes light up and then fade. A click
 * sends a radial burst. A still cursor barely pushes, so there is never a
 * permanent hole: the field stirs, glows and settles back.
 *
 * Offsets are solved in pixels and converted to a world-space displacement
 * along the camera's right/up axes, so the effect reads the same at any zoom.
 */

export interface CursorState {
  x: number; y: number;        // current pointer, CSS px relative to canvas
  px: number; py: number;      // pointer position last frame
  vx: number; vy: number;      // smoothed pointer velocity, px/s
  active: boolean;             // pointer is over the canvas
  burst: { x: number; y: number; t: number } | null; // last click
}

export function createCursorState(): CursorState {
  return { x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, active: false, burst: null };
}

const RADIUS = 125;          // px reach of the wake
const PUSH = 1300;           // px/s² away from the cursor path while moving
const IDLE_PUSH = 0.12;      // fraction of PUSH applied when the cursor is still
const DRAG = 1.3;            // how strongly particles get swept along
const SPRING = 9;            // pull back to rest
const DAMP = 3.4;            // velocity damping per second
const BURST_RADIUS = 260;
const BURST_SPEED = 550;     // px/s impulse at the click point
const LIGHT_DECAY = 1.6;     // per second

export class CursorWake {
  ox: Float32Array; oy: Float32Array; vx: Float32Array; vy: Float32Array; light: Float32Array;
  private lastBurst = -1;

  constructor(n: number) {
    this.ox = new Float32Array(n); this.oy = new Float32Array(n);
    this.vx = new Float32Array(n); this.vy = new Float32Array(n);
    this.light = new Float32Array(n);
  }

  /**
   * Advance the wake. `positions` holds the particles' rest positions (xyz).
   * Writes world-space displacement into `out` (xyz) and returns whether any
   * particle is displaced.
   */
  step(
    positions: ArrayLike<number>,
    count: number,
    out: Float32Array,
    camera: THREE.PerspectiveCamera,
    viewW: number,
    viewH: number,
    cursor: CursorState,
    dt: number,
    strength: number,
  ): boolean {
    dt = Math.min(dt, 1 / 30);
    const e = _vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    const m = camera.matrixWorld.elements;
    const rx = m[0], ry = m[1], rz = m[2];   // camera right
    const ux = m[4], uy = m[5], uz = m[6];   // camera up
    const pxPerWorldAtW1 = viewH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));

    // Cursor sweep segment this frame.
    const sx = cursor.px, sy = cursor.py;
    const dx = cursor.x - sx, dy = cursor.y - sy;
    const segLen2 = dx * dx + dy * dy;
    const speed = Math.hypot(cursor.vx, cursor.vy);
    const motion = Math.min(1, speed / 600);
    const pushScale = (IDLE_PUSH + (1 - IDLE_PUSH) * motion) * strength;
    const near = cursor.active && strength > 0;
    const minX = Math.min(sx, cursor.x) - RADIUS, maxX = Math.max(sx, cursor.x) + RADIUS;
    const minY = Math.min(sy, cursor.y) - RADIUS, maxY = Math.max(sy, cursor.y) + RADIUS;

    const burst = cursor.burst && cursor.burst.t !== this.lastBurst ? cursor.burst : null;
    if (burst) this.lastBurst = burst.t;

    const springDecay = Math.exp(-DAMP * dt);
    const lightDecay = Math.exp(-(strength < 0.05 ? 8 : LIGHT_DECAY) * dt); // clear quickly when the wake is off
    let any = false;

    for (let i = 0; i < count; i++) {
      let ox = this.ox[i], oy = this.oy[i], vx = this.vx[i], vy = this.vy[i];
      let light = this.light[i] * lightDecay;
      const idle = ox === 0 && oy === 0 && vx === 0 && vy === 0;

      // Project rest position to screen.
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      const w = e[3] * x + e[7] * y + e[11] * z + e[15];
      if (w <= 0) {
        if (!idle) { this.ox[i] = this.oy[i] = this.vx[i] = this.vy[i] = 0; }
        out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = 0;
        this.light[i] = 0;
        continue;
      }
      const scrX = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w * 0.5 + 0.5) * viewW + ox;
      const scrY = (-(e[1] * x + e[5] * y + e[9] * z + e[13]) / w * 0.5 + 0.5) * viewH + oy;

      let ax = 0, ay = 0;
      let touched = false;

      if (near && scrX > minX && scrX < maxX && scrY > minY && scrY < maxY) {
        // Distance to the swept segment.
        const t = segLen2 > 0 ? Math.max(0, Math.min(1, ((scrX - sx) * dx + (scrY - sy) * dy) / segLen2)) : 1;
        const lx = scrX - (sx + dx * t), ly = scrY - (sy + dy * t);
        const d = Math.hypot(lx, ly);
        const f = Math.max(0, 1 - d / RADIUS);
        if (f > 0) {
          const f2 = f * f;
          const nx = d > 0.001 ? lx / d : 1, ny = d > 0.001 ? ly / d : 0;
          ax += nx * PUSH * f2 * pushScale + cursor.vx * f2 * DRAG * strength;
          ay += ny * PUSH * f2 * pushScale + cursor.vy * f2 * DRAG * strength;
          light = Math.max(light, f2 * (0.25 + 0.45 * motion));
          touched = true;
        }
      }

      if (burst && strength > 0) {
        const bx = scrX - burst.x, by = scrY - burst.y;
        const d = Math.hypot(bx, by);
        const f = Math.max(0, 1 - d / BURST_RADIUS);
        if (f > 0) {
          const k = BURST_SPEED * f * f * strength;
          vx += (d > 0.001 ? bx / d : 1) * k;
          vy += (d > 0.001 ? by / d : 0) * k;
          light = Math.max(light, f * 0.7);
          touched = true;
        }
      }

      if (idle && !touched) {
        this.light[i] = light < 0.002 ? 0 : light;
        out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = 0;
        continue;
      }

      ax -= ox * SPRING * SPRING * 0.25;
      ay -= oy * SPRING * SPRING * 0.25;
      vx = (vx + ax * dt) * springDecay;
      vy = (vy + ay * dt) * springDecay;
      ox += vx * dt;
      oy += vy * dt;

      if (!touched && Math.abs(ox) + Math.abs(oy) < 0.05 && Math.abs(vx) + Math.abs(vy) < 0.5) {
        ox = oy = vx = vy = 0;
      }

      this.ox[i] = ox; this.oy[i] = oy; this.vx[i] = vx; this.vy[i] = vy;
      this.light[i] = light < 0.002 ? 0 : light;

      // Pixels → world along camera right/up (screen y points down).
      const wpp = w / pxPerWorldAtW1;
      const wx = ox * wpp, wy = -oy * wpp;
      out[i * 3] = rx * wx + ux * wy;
      out[i * 3 + 1] = ry * wx + uy * wy;
      out[i * 3 + 2] = rz * wx + uz * wy;
      if (ox !== 0 || oy !== 0) any = true;
    }
    return any;
  }
}

const _vp = new THREE.Matrix4();

/** Track pointer position, velocity and clicks on a canvas element. */
export function trackCursor(el: HTMLElement, state: CursorState): () => void {
  let lastT = 0;
  const move = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const now = performance.now();
    if (!state.active) { state.x = state.px = x; state.y = state.py = y; }
    const dtMs = Math.max(1, now - lastT);
    const k = 1 - Math.exp(-dtMs / 60);
    state.vx += ((x - state.x) / dtMs * 1000 - state.vx) * k;
    state.vy += ((y - state.y) / dtMs * 1000 - state.vy) * k;
    state.x = x; state.y = y; lastT = now;
    state.active = true;
  };
  const leave = () => { state.active = false; state.vx = state.vy = 0; };
  const down = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    // Click bursts are off: a click should land on a song, not push songs away.
    void r; void e;
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('pointerdown', down);
  return () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerleave', leave);
    el.removeEventListener('pointerdown', down);
  };
}

/** Call once per frame after stepping wakes: closes the sweep segment and lets velocity fall off when the pointer stops. */
export function endCursorFrame(state: CursorState, dt: number) {
  state.px = state.x; state.py = state.y;
  const k = Math.exp(-8 * dt);
  state.vx *= k; state.vy *= k;
}
