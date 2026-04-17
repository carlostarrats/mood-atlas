# Gargantua View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a toggleable Gargantua (Interstellar-style black hole) sub-mode to the "My Music" view, with a ray-marched gravitational-lensing shader background and songs morphing into 9 emotion-based orbital rings, on a ~2.8s cinematic transition.

**Architecture:** `gargantua` boolean state lives in `MoodAtlas.tsx` (the portfolio wraps state there, not `App.tsx`), threaded to `Header` (for the toggle button) and `MoodAtlasScene` (for scene behavior). A `transitionT: 0→1` ref, driven by `useFrame` inside `MoodAtlasScene`, is passed to both `SongGalaxy` (to blend the existing per-song orbital positions with ring orbits, and to fade the N-body background star/gas/glow clouds) and a new `GargantuaBackground` component (a fullscreen R3F shader quad). Gargantua shader owns the background in Personal mode; the existing `StarfieldSkybox` continues to own Discover mode.

**Spec deferrals acknowledged:** The spec mentions rendering the shader at 0.75× resolution and a dedicated offscreen HDR framebuffer chain. This plan implements the shader as a **single-pass fullscreen quad at native resolution**, with in-shader cheap-bloom as the final step. This is simpler to ship and performs adequately on the target machines. If the Task 12 performance sanity pass fails (<45fps), revisit by adding `react-three/postprocessing`'s `Resolution` + `Bloom` effects, but don't pre-optimize.

**Tech Stack:** React 18, TypeScript, Vite, React Three Fiber (`@react-three/fiber`), Three.js 0.158, drei. No test framework is installed — **verification is visual, via the Vite dev server at http://localhost:5173/**.

**Important ground rules:**
- **Never commit without explicit user approval.** Every commit step in this plan says "ask user first." Do not auto-commit.
- **Never revert files** (no `git checkout`, `git restore`, `git reset --hard`, etc.).
- All file paths are relative to `mood-atlas-src/`.

---

## File Structure

**New files:**

| Path | Responsibility |
|---|---|
| `src/utils/emotionRings.ts` | Pure functions: ring configs (9 tilted axes), ring assignment for songs, per-frame orbit position computation. No React/Three deps at top level (imports `THREE.Vector3`). |
| `src/components/shaders/gargantua.ts` | GLSL source strings (vert + frag) as exported template literals. |
| `src/components/GargantuaBackground.tsx` | R3F component: fullscreen quad with `ShaderMaterial`. Uniforms for time, camera, `uTransitionT`, cubemap, reduced-quality flag. |

**Modified files:**

| Path | What changes |
|---|---|
| `src/components/Header.tsx` | New Gargantua toggle button. New props `gargantuaActive`, `onGargantuaToggle`. |
| `src/components/MoodAtlas.tsx` | New `gargantua` state, plumbed to `Header` and `MoodAtlasScene`. |
| `src/components/MoodAtlasScene.tsx` | Accept `gargantua` prop. Drive `transitionT` ref in `useFrame`. Mount `<GargantuaBackground />` in Personal mode (replacing `<StarfieldSkybox />` in Personal mode only — Discover mode still uses `StarfieldSkybox`). Gate `<CRTPostProcessing />` off when `transitionT > 0.5`. Pass `gargantua` + `transitionT` to `SongGalaxy`. |
| `src/components/SongGalaxy.tsx` | New props `gargantua`, `transitionTRef`. Inside the existing matrix-write loop (lines ~684–749), compute ring-orbit target positions and lerp each song's rendered position based on `transitionT`. Fade background star/gas/glow particle opacities by `(1 - transitionT)`. Pause N-body physics step when `transitionT > 0.85`. |

---

## Task 1: Add the Gargantua toggle button and plumbing

Creates a visible, working toggle with no visual effect yet. Verifies state threading end-to-end before any shader work.

**Files:**
- Modify: `src/components/Header.tsx`
- Modify: `src/components/MoodAtlas.tsx`
- Modify: `src/components/MoodAtlasScene.tsx`

- [ ] **Step 1.1: Add state + props in MoodAtlas.tsx**

At `src/components/MoodAtlas.tsx`, add a new state declaration beside the other `useState` calls (after line 35, `const [showEmotionColors, setShowEmotionColors] = useState(false);`):

```tsx
const [gargantua, setGargantua] = useState(false);
```

Pass to `<Header />` as two new props:

```tsx
<Header
  /* ...existing props... */
  gargantuaActive={gargantua}
  onGargantuaToggle={() => setGargantua(v => !v)}
/>
```

Pass to `<MoodAtlasScene />` as one new prop:

```tsx
<MoodAtlasScene
  /* ...existing props... */
  gargantua={gargantua}
/>
```

Also: when `handleViewModeChange` fires, force `setGargantua(false)` so switching to Discover never leaves Gargantua on invisibly. Add this line inside `handleViewModeChange` before `loadCityCharts`:

```tsx
setGargantua(false);
```

- [ ] **Step 1.2: Render the toggle button in Header.tsx**

At `src/components/Header.tsx`, add two props to the `HeaderProps` interface:

```tsx
gargantuaActive?: boolean;
onGargantuaToggle?: () => void;
```

Destructure them in the component signature:

```tsx
const Header: React.FC<HeaderProps> = ({
  /* ...existing... */
  gargantuaActive = false,
  onGargantuaToggle,
}) => {
```

Inside the `!examineMode && onViewModeChange && (...)` block is the existing view-mode toggle. Immediately **after** that block (still inside the button row `div`), add:

```tsx
{viewMode === 'personal' && !examineMode && onGargantuaToggle && (
  <div
    onClick={onGargantuaToggle}
    className={`backdrop-blur-md rounded-lg p-3 cursor-pointer transition-colors border ${
      gargantuaActive
        ? 'bg-white/20 border-white/40 text-white'
        : 'bg-transparent border-white/20 text-gray-400 hover:text-white hover:border-white/40'
    }`}
    aria-label={gargantuaActive ? 'Switch to galaxy view' : 'Switch to Gargantua view'}
  >
    <div className="flex items-center gap-2 text-xs font-mono">
      {/* Circle-with-ring Gargantua silhouette */}
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1" opacity="0.5" />
        <circle cx="8" cy="8" r="3.5" fill="currentColor" />
      </svg>
      <span>{gargantuaActive ? 'Galaxy' : 'Gargantua'}</span>
    </div>
  </div>
)}
```

- [ ] **Step 1.3: Add placeholder prop to MoodAtlasScene.tsx**

At `src/components/MoodAtlasScene.tsx`, add `gargantua?: boolean;` to `MoodAtlasSceneProps`:

```tsx
interface MoodAtlasSceneProps {
  /* ...existing... */
  gargantua?: boolean;
}
```

Destructure with a default in the component signature:

```tsx
const MoodAtlasScene: React.FC<MoodAtlasSceneProps> = ({
  /* ...existing... */
  gargantua = false,
}) => {
```

Don't use it yet — just accept the prop so the type-check passes.

- [ ] **Step 1.4: Verify in the browser**

If the dev server isn't running:

```
cd mood-atlas-src && npm run dev
```

Open http://localhost:5173/.

**Expected:**
- In "My Music" view: a new "Gargantua" button appears in the top-right button row, beside "Reset View". Clicking it toggles: label flips to "Galaxy", background highlights the pill white.
- In Global (Discover) view: the Gargantua button is hidden.
- In examine mode: the Gargantua button is hidden.
- No console errors.

- [ ] **Step 1.5: Ask user before committing**

Per `CLAUDE.md`: never commit without explicit approval. Ask the user: *"Task 1 done — toggle button and state plumbing working. Commit now?"* Only proceed with git if they say yes. If approved:

```bash
git add src/components/Header.tsx src/components/MoodAtlas.tsx src/components/MoodAtlasScene.tsx
git commit -m "Add Gargantua toggle button and state plumbing"
```

---

## Task 2: Emotion ring utility

Pure TS module. No UI changes yet.

**Files:**
- Create: `src/utils/emotionRings.ts`

- [ ] **Step 2.1: Write the ring module**

Create `src/utils/emotionRings.ts`:

```ts
import * as THREE from 'three';

export type EmotionName =
  | 'Happy'
  | 'Energetic'
  | 'Angry'
  | 'Excited'
  | 'Romantic'
  | 'Melancholic'
  | 'Peaceful'
  | 'Calm'
  | 'Sad';

export interface RingConfig {
  emotion: EmotionName;
  /** Tilt axis (unit vector). Ring plane is perpendicular to this axis. */
  axis: THREE.Vector3;
  /** Base orbital radius in world units (Three.js scene scale). */
  baseRadius: number;
  /** Emotion color hex used when showEmotionColors is on. */
  color: string;
  /** Angular speed (rad/s). Negative = retrograde. */
  angularSpeed: number;
}

/**
 * Base radius is ~2.6× the accretion disk outer radius so rings always sit
 * comfortably outside the disk. Disk outer radius is tuned at ~180 in world units.
 */
const DISK_OUTER_RADIUS = 180;

/** 9 rings, each tilted on a distinct axis so they interlock like a gyroscope. */
export const RING_CONFIGS: RingConfig[] = [
  { emotion: 'Happy',       axis: new THREE.Vector3( 0.00,  1.00,  0.00).normalize(), baseRadius: DISK_OUTER_RADIUS * 2.6,  color: '#ffd93d', angularSpeed:  0.055 },
  { emotion: 'Energetic',   axis: new THREE.Vector3( 0.30,  0.90,  0.31).normalize(), baseRadius: DISK_OUTER_RADIUS * 2.9,  color: '#ff9f1c', angularSpeed:  0.048 },
  { emotion: 'Angry',       axis: new THREE.Vector3( 0.65,  0.60,  0.46).normalize(), baseRadius: DISK_OUTER_RADIUS * 3.2,  color: '#ff3b30', angularSpeed: -0.044 },
  { emotion: 'Excited',     axis: new THREE.Vector3(-0.35,  0.85,  0.40).normalize(), baseRadius: DISK_OUTER_RADIUS * 3.5,  color: '#ff2d95', angularSpeed:  0.041 },
  { emotion: 'Romantic',    axis: new THREE.Vector3( 0.20,  0.70, -0.68).normalize(), baseRadius: DISK_OUTER_RADIUS * 3.8,  color: '#b5179e', angularSpeed:  0.038 },
  { emotion: 'Melancholic', axis: new THREE.Vector3(-0.55,  0.60, -0.58).normalize(), baseRadius: DISK_OUTER_RADIUS * 4.1,  color: '#3a86ff', angularSpeed: -0.035 },
  { emotion: 'Peaceful',    axis: new THREE.Vector3( 0.70,  0.50, -0.51).normalize(), baseRadius: DISK_OUTER_RADIUS * 4.4,  color: '#52b788', angularSpeed:  0.033 },
  { emotion: 'Calm',        axis: new THREE.Vector3(-0.70,  0.50,  0.51).normalize(), baseRadius: DISK_OUTER_RADIUS * 4.7,  color: '#2ec4b6', angularSpeed:  0.030 },
  { emotion: 'Sad',         axis: new THREE.Vector3( 0.00,  0.30,  0.95).normalize(), baseRadius: DISK_OUTER_RADIUS * 5.0,  color: '#4361ee', angularSpeed: -0.028 },
];

/** Map from emotion name to its ring config + index. */
const ringByEmotion = new Map<EmotionName, { config: RingConfig; index: number }>();
RING_CONFIGS.forEach((config, index) => ringByEmotion.set(config.emotion, { config, index }));

/** Unknown emotions fall back to the middle ring (Romantic) to avoid crashes. */
const FALLBACK_RING = ringByEmotion.get('Romantic')!;

export interface RingAssignment {
  ringIndex: number;
  indexInRing: number;
  ringLength: number;
  config: RingConfig;
}

/**
 * Given a song list, returns a Map<songId, RingAssignment>.
 * Songs are bucketed by primaryEmotion. Within a bucket, they're sorted by energy
 * (descending) so high-energy songs sit closer to the inner orbital radius of the ring.
 */
export function assignSongsToRings(
  songs: { id: string; primaryEmotion?: string; energy?: number }[]
): Map<string, RingAssignment> {
  const buckets = new Map<EmotionName, { id: string; energy: number }[]>();
  for (const config of RING_CONFIGS) buckets.set(config.emotion, []);

  for (const song of songs) {
    const emotion = (song.primaryEmotion as EmotionName | undefined) ?? 'Romantic';
    const bucket = buckets.get(emotion) ?? buckets.get('Romantic')!;
    bucket.push({ id: song.id, energy: song.energy ?? 0.5 });
  }

  const assignments = new Map<string, RingAssignment>();
  for (const [emotion, bucket] of buckets.entries()) {
    bucket.sort((a, b) => b.energy - a.energy);
    const lookup = ringByEmotion.get(emotion) ?? FALLBACK_RING;
    bucket.forEach((entry, indexInRing) => {
      assignments.set(entry.id, {
        ringIndex: lookup.index,
        indexInRing,
        ringLength: bucket.length,
        config: lookup.config,
      });
    });
  }
  return assignments;
}

/** Scratch vectors reused per call to avoid GC churn during useFrame. */
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _out = new THREE.Vector3();

/**
 * Compute the world-space orbital position for a song at wall-clock time `t` (seconds).
 *
 * Each ring's plane is perpendicular to `config.axis`. Two basis vectors `u`, `v` span
 * the plane. Radius within the ring is staggered around `baseRadius` based on
 * indexInRing so songs in the same ring don't overlap. Phase is staggered too.
 */
export function computeRingOrbitPosition(
  assignment: RingAssignment,
  t: number,
  outTarget?: THREE.Vector3
): THREE.Vector3 {
  const { config, indexInRing, ringLength } = assignment;

  // Deterministic per-song radius offset: spreads songs across ±18% of baseRadius
  // via a golden-ratio-ish sequence so the distribution looks organic, not striped.
  const golden = 0.6180339887;
  const radiusJitter = (((indexInRing * golden) % 1) * 2 - 1) * 0.18;
  const radius = config.baseRadius * (1 + radiusJitter);

  // Deterministic per-song phase offset: evenly spaced + fine golden jitter.
  const basePhase = (indexInRing / Math.max(ringLength, 1)) * Math.PI * 2;
  const phaseJitter = ((indexInRing * 7 * golden) % 1) * 0.4;
  const theta = basePhase + phaseJitter + t * config.angularSpeed;

  // Build an orthonormal plane basis (u, v) perpendicular to config.axis.
  // Pick a reference vector not parallel to axis, then Gram-Schmidt.
  const ref = Math.abs(config.axis.y) < 0.9
    ? _u.set(0, 1, 0)
    : _u.set(1, 0, 0);
  _u.crossVectors(config.axis, ref).normalize();           // first basis vector
  _v.crossVectors(config.axis, _u).normalize();            // second basis vector

  const target = outTarget ?? _out;
  target.set(0, 0, 0);
  target.addScaledVector(_u, Math.cos(theta) * radius);
  target.addScaledVector(_v, Math.sin(theta) * radius);
  return target;
}
```

- [ ] **Step 2.2: Smoke-test the math in a dev log**

Temporarily add this to the top of `MoodAtlasScene.tsx` (imports) just to verify no runtime crash on the module load:

```tsx
import { assignSongsToRings, computeRingOrbitPosition } from '@/utils/emotionRings';
```

Then TEMPORARILY add a `useEffect` inside `MoodAtlasScene` that runs once:

```tsx
useEffect(() => {
  if (songs.length === 0) return;
  const assignments = assignSongsToRings(songs);
  const first = songs[0];
  const a = assignments.get(first.id);
  if (a) {
    const pos = computeRingOrbitPosition(a, 0);
    console.log('[Gargantua] ring check', first.primaryEmotion, a.ringIndex, pos.toArray());
  }
}, [songs]);
```

- [ ] **Step 2.3: Verify in the browser**

Refresh http://localhost:5173/, open the console. You should see a `[Gargantua] ring check` log with an emotion name, a ring index 0–8, and a position roughly 400–1000 away from origin. No errors.

- [ ] **Step 2.4: Remove the smoke-test code**

Delete both the temporary `useEffect` AND the temporary `import` from `MoodAtlasScene.tsx`. (The real import gets re-added in Task 3.) Verify no console warnings remain on refresh.

- [ ] **Step 2.5: Ask user before committing**

Ask: *"Task 2 done — ring utility in place. Commit now?"* If yes:

```bash
git add src/utils/emotionRings.ts
git commit -m "Add emotion ring utility for Gargantua song orbits"
```

---

## Task 3: Morph songs into ring orbits (hard swap, no transition yet)

Adds the `gargantua` + `transitionT` props to `SongGalaxy`. Positions hard-swap when the toggle flips. Transition animation comes in Task 4.

**Files:**
- Modify: `src/components/SongGalaxy.tsx`
- Modify: `src/components/MoodAtlasScene.tsx`

- [ ] **Step 3.1: Extend SongGalaxy props**

In `src/components/SongGalaxy.tsx`, at the `SongGalaxyProps` interface (around line 237), add:

```tsx
gargantua?: boolean;
/** Ref to a 0→1 scalar. Read per-frame inside useFrame. */
transitionTRef?: React.MutableRefObject<number>;
```

Destructure in the component signature:

```tsx
const SongGalaxy: React.FC<SongGalaxyProps> = ({
  songs,
  onSongClick,
  onSongHover,
  selectedSongId,
  highlightedEmotion,
  showEmotionColors,
  onTimeUpdate,
  gargantua = false,
  transitionTRef,
}) => {
```

- [ ] **Step 3.2: Import and compute ring assignments**

Near the top of `src/components/SongGalaxy.tsx`, add to imports:

```tsx
import { assignSongsToRings, computeRingOrbitPosition } from '@/utils/emotionRings';
```

Inside the component body, memoize the per-song ring assignment against the songs array. Add right after the `configRef` block (around line 281):

```tsx
const ringAssignments = useMemo(() => assignSongsToRings(songs), [songs]);
```

- [ ] **Step 3.3: Blend song positions inside the matrix-write loop**

**Correction to the earlier architecture note:** songs in `SongGalaxy.tsx` are NOT positioned from N-body `bodies[]`. They're positioned from deterministic orbital parameters (see lines ~700–705: `currentAngle`, `currentRadius`, orbital `p.speed * t`). The N-body sim drives the *background star/gas/glow particle clouds*, not the song orbs.

The song matrix-write loop is around lines **684–749** of `SongGalaxy.tsx`. Inside it, the final 3 lines are:

```tsx
dummy.makeTranslation(x, y, z);
dummy.scale(new THREE.Vector3(s, s, s));
meshRef.current.setMatrixAt(i, dummy);
```

Replace **just the `dummy.makeTranslation(x, y, z);` line** with blended position logic. Pull `tT` and scratch vectors out of the loop. Right before the `for` loop at line 689:

```tsx
const tT = transitionTRef?.current ?? 0;
```

And replace the `makeTranslation(x, y, z)` with:

```tsx
// Galaxy position is (x, y, z) computed above.
// Gargantua position = emotion ring orbit.
_galaxyPos.set(x, y, z);

const a = ringAssignments.get(song.id);
if (a && tT > 0.0001) {
  computeRingOrbitPosition(a, t, _ringPos);   // t is the wall-clock scalar already in scope
  _finalPos.copy(_galaxyPos).lerp(_ringPos, tT);
} else {
  _finalPos.copy(_galaxyPos);
}

dummy.makeTranslation(_finalPos.x, _finalPos.y, _finalPos.z);
```

Hoist these to module scope (outside the component, near the top of `SongGalaxy.tsx`):

```tsx
const _galaxyPos = new THREE.Vector3();
const _ringPos = new THREE.Vector3();
const _finalPos = new THREE.Vector3();
```

- [ ] **Step 3.4: Fade background particles in Gargantua mode**

The N-body background clouds (`starsRef`, `gasRef`, `glowRef`) would clash with the Gargantua shader's starfield. Fade their opacity as `transitionT` rises.

Inside the same main `useFrame` in `SongGalaxy.tsx`, near where those refs are used for rendering (grep for `starsRef.current.material` to find the block), add opacity modulation. The existing code likely does something like `material.opacity = configRef.current.starOpacity`. Change it to also scale by `(1 - tT)`:

```tsx
if (starsRef.current) {
  const mat = starsRef.current.material as THREE.PointsMaterial;
  mat.opacity = configRef.current.starOpacity * (1 - tT);
  mat.transparent = true;
}
if (gasRef.current) {
  const mat = gasRef.current.material as THREE.PointsMaterial;
  mat.opacity = configRef.current.gasOpacity * (1 - tT);
  mat.transparent = true;
}
if (glowRef.current) {
  const mat = glowRef.current.material as THREE.PointsMaterial;
  mat.opacity = 1.0 * (1 - tT);                // adjust to match existing base value
  mat.transparent = true;
}
```

Also pause the N-body physics step when `tT > 0.85` (saves CPU). Grep for `gravityMain.updateForces` or `verletPositionStep` — wrap them:

```tsx
if (tT < 0.85) {
  // existing physics calls untouched
}
```

(If the existing code has its own `physicsStart`/`physicsEnd` gates, AND this new gate together.)

- [ ] **Step 3.5: Wire the transitionT ref in MoodAtlasScene**

In `src/components/MoodAtlasScene.tsx`, add a ref near the other refs at the top of the component body:

```tsx
const transitionTRef = useRef(0);
```

Re-add the import (removed in Task 2):

```tsx
// (no emotionRings import needed here yet — just ensure types are clean)
```

For this task, set `transitionTRef.current` directly from the `gargantua` prop via `useEffect` (hard swap — animation added in Task 4):

```tsx
useEffect(() => {
  transitionTRef.current = gargantua ? 1 : 0;
}, [gargantua]);
```

Pass both props down to `<SongGalaxy />`:

```tsx
<SongGalaxy
  /* ...existing... */
  gargantua={gargantua}
  transitionTRef={transitionTRef}
/>
```

- [ ] **Step 3.6: Verify in the browser**

Refresh http://localhost:5173/. Songs should appear as the normal galaxy.

Click **Gargantua** button:
- Songs instantly snap to 9 distinct tilted rings around the center
- Each ring visibly tilted on a different axis
- Songs within a ring orbit (rotate) slowly around the center
- No console errors

Click again (**Galaxy**):
- Songs instantly snap back toward galaxy positions
- Physics resumes

If the song positions look wrong (clumped, offscreen), check:
- `DISK_OUTER_RADIUS` in `emotionRings.ts` — may need to be tuned to your scene scale; inspect current galaxy extents
- Whether SongGalaxy uses world units matching the ring radii

- [ ] **Step 3.7: Ask user before committing**

Ask: *"Task 3 done — songs morph into rings on toggle (no animation yet). Commit?"* If yes:

```bash
git add src/components/SongGalaxy.tsx src/components/MoodAtlasScene.tsx
git commit -m "Morph songs into emotion rings on Gargantua toggle"
```

---

## Task 4: Smooth transition driver + bezier-curved paths

Replaces the instant snap with the ~2.8s cinematic morph, including inward-arcing bezier paths and stagger by ring radius.

**Files:**
- Modify: `src/components/MoodAtlasScene.tsx`
- Modify: `src/components/SongGalaxy.tsx`

- [ ] **Step 4.1: Drive transitionT with useFrame in MoodAtlasScene**

Remove the hard-swap `useEffect` from Task 3 (Step 3.5). Replace with a target ref and a frame-driven lerp. Put this inside a small component rendered inside the `<Canvas>` (because `useFrame` only works inside the Canvas tree). Add near the other in-canvas helpers like `CameraAnimator`:

```tsx
const TransitionDriver: React.FC<{
  target: number;
  transitionTRef: React.MutableRefObject<number>;
  durationOn?: number;
  durationOff?: number;
}> = ({ target, transitionTRef, durationOn = 2.8, durationOff = 2.4 }) => {
  useFrame((_, delta) => {
    const current = transitionTRef.current;
    if (current === target) return;
    const duration = target > current ? durationOn : durationOff;
    const step = delta / duration;
    if (target > current) {
      transitionTRef.current = Math.min(target, current + step);
    } else {
      transitionTRef.current = Math.max(target, current - step);
    }
  });
  return null;
};
```

And render it inside the `<Canvas>`:

```tsx
<TransitionDriver target={gargantua ? 1 : 0} transitionTRef={transitionTRef} />
```

- [ ] **Step 4.2: Bezier-curved song paths during transition**

In `SongGalaxy.tsx`, replace the plain `tmpPos.lerp(ringPos, tT)` from Task 3 with a quadratic bezier that arcs inward. Inside the per-song loop:

```tsx
const a = ringAssignments.get(song.id);
if (a && tT > 0.0001) {
  computeRingOrbitPosition(a, wallTime, ringPos);

  // Ring-radius-based stagger: inner rings finish sooner.
  // a.ringIndex 0 = innermost, 8 = outermost.
  const staggerLead = 0.18; // 18% of transition duration of head-start for inner rings
  const staggerPerRing = staggerLead / 8;
  const localT = Math.max(0, Math.min(1, (tT - (8 - a.ringIndex) * staggerPerRing) / (1 - staggerLead)));
  const eased = localT * localT * (3 - 2 * localT); // smoothstep

  // Midpoint biased toward Gargantua's center (0,0,0): 40% of the way + a
  // perpendicular nudge so paths don't all converge on the origin.
  _bezierMid.copy(body.position).multiplyScalar(0.4);
  _bezierA.copy(body.position).lerp(_bezierMid, eased);   // a(t) = lerp(start, mid)
  _bezierB.copy(_bezierMid).lerp(ringPos, eased);         // b(t) = lerp(mid, end)
  _bezierA.lerp(_bezierB, eased);                          // final = lerp(a, b)

  tmpPos.copy(_bezierA);
}
```

Hoist these scratch vectors to module scope (outside the component):

```tsx
const _bezierMid = new THREE.Vector3();
const _bezierA = new THREE.Vector3();
const _bezierB = new THREE.Vector3();
```

- [ ] **Step 4.3: Verify in the browser**

Refresh. Toggle **Gargantua**:
- Over ~2.8s, songs sweep along curving paths toward their rings
- Inner-ring songs arrive first, outer rings last
- Paths arc inward (toward the center) before settling — not straight lines
- Orbital rotation kicks in as each song reaches its ring

Toggle back (**Galaxy**):
- Over ~2.4s, songs sweep back toward galaxy positions
- Smooth, no jitter

If the stagger feels backwards (outer first), flip `(8 - a.ringIndex)` to `a.ringIndex`.

- [ ] **Step 4.4: Ask user before committing**

Ask: *"Task 4 done — cinematic morph transition in place. Commit?"* If yes:

```bash
git add src/components/MoodAtlasScene.tsx src/components/SongGalaxy.tsx
git commit -m "Animate song ring morph with bezier curves and stagger"
```

---

## Task 5: Gargantua shader scaffold + un-warped starfield

Adds the shader component. No lensing yet — just the cubemap sampled straight, to verify the framebuffer pipeline and camera ray reconstruction.

**Files:**
- Create: `src/components/shaders/gargantua.ts`
- Create: `src/components/GargantuaBackground.tsx`
- Modify: `src/components/MoodAtlasScene.tsx`

- [ ] **Step 5.1: Create the shader source**

Create `src/components/shaders/gargantua.ts`:

```ts
export const gargantuaVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    // Fullscreen triangle via NDC: the geometry is a plane in clip space
    gl_Position = vec4(position.xy, 0.999, 1.0);
  }
`;

export const gargantuaFragmentShader = /* glsl */ `
  precision highp float;

  uniform samplerCube uStarfield;
  uniform mat4 uInverseView;          // camera world matrix (used to build view rays)
  uniform mat4 uInverseProjection;    // inverse of projection matrix
  uniform float uTransitionT;         // 0 = galaxy, 1 = gargantua
  uniform float uTime;
  uniform vec2 uResolution;
  uniform bool uReduced;              // reduced-quality flag

  varying vec2 vUv;

  vec3 cameraRay(vec2 uv) {
    vec4 clip = vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec4 eye = uInverseProjection * clip;
    eye = vec4(eye.xy, -1.0, 0.0);
    vec3 dir = normalize((uInverseView * eye).xyz);
    return dir;
  }

  void main() {
    vec3 ray = cameraRay(vUv);
    vec3 stars = textureCube(uStarfield, ray).rgb;
    gl_FragColor = vec4(stars, 1.0);
  }
`;
```

- [ ] **Step 5.2: Create the background component**

Create `src/components/GargantuaBackground.tsx`:

```tsx
import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { gargantuaVertexShader, gargantuaFragmentShader } from './shaders/gargantua';

interface GargantuaBackgroundProps {
  transitionTRef: React.MutableRefObject<number>;
  reduced?: boolean;
}

const GargantuaBackground: React.FC<GargantuaBackgroundProps> = ({
  transitionTRef,
  reduced = false,
}) => {
  const { camera, size } = useThree();
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const starfieldRef = useRef<THREE.CubeTexture | null>(null);

  // Load the cubemap once on mount.
  useEffect(() => {
    const loader = new THREE.CubeTextureLoader();
    loader.setPath('/starfield/');
    const tex = loader.load(['px.jpg', 'nx.jpg', 'py.jpg', 'ny.jpg', 'pz.jpg', 'nz.jpg']);
    tex.colorSpace = THREE.SRGBColorSpace;
    starfieldRef.current = tex;
    if (matRef.current) {
      matRef.current.uniforms.uStarfield.value = tex;
    }
    return () => {
      tex.dispose();
    };
  }, []);

  const uniforms = useMemo(() => ({
    uStarfield: { value: null as THREE.CubeTexture | null },
    uInverseView: { value: new THREE.Matrix4() },
    uInverseProjection: { value: new THREE.Matrix4() },
    uTransitionT: { value: 0 },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(size.width, size.height) },
    uReduced: { value: reduced },
  }), [reduced, size.width, size.height]);

  useFrame((_, delta) => {
    if (!matRef.current) return;
    const u = matRef.current.uniforms;
    u.uTime.value += delta;
    u.uTransitionT.value = transitionTRef.current;
    u.uInverseView.value.copy(camera.matrixWorld);
    u.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    u.uResolution.value.set(size.width, size.height);
  });

  return (
    <mesh frustumCulled={false} renderOrder={-1000}>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        ref={matRef}
        vertexShader={gargantuaVertexShader}
        fragmentShader={gargantuaFragmentShader}
        uniforms={uniforms}
        depthTest={false}
        depthWrite={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
};

export default GargantuaBackground;
```

- [ ] **Step 5.3: Mount in MoodAtlasScene**

In `src/components/MoodAtlasScene.tsx`, add import:

```tsx
import GargantuaBackground from './GargantuaBackground';
```

Replace the existing `<StarfieldSkybox visible={!isExamining} />` with a conditional that hands off to `GargantuaBackground` in Personal mode:

```tsx
{/* Background: Gargantua shader owns Personal; StarfieldSkybox owns Discover */}
{viewMode === 'personal' && !isExamining && (
  <GargantuaBackground transitionTRef={transitionTRef} />
)}
{viewMode === 'discover' && !isExamining && (
  <StarfieldSkybox visible={true} />
)}
```

(Keep the original `StarfieldSkybox` component and its definition — we still use it for Discover.)

- [ ] **Step 5.4: Verify in the browser**

Refresh. In "My Music" view with Gargantua **off**:
- You see the starfield as before (via the shader, un-warped). Visually identical to the old skybox.

Toggle **Gargantua on**:
- Still just starfield. Same as off. **That's expected at this task** — we haven't added the black hole or lensing yet.

In "Global" (Discover) mode:
- Starfield still renders via the old `StarfieldSkybox`. Identical to before.

No console errors. No black screen. If you see a black screen: the fullscreen triangle likely wrote outside the expected depth; double-check `renderOrder={-1000}` and `depthTest={false}`.

- [ ] **Step 5.5: Ask user before committing**

Ask: *"Task 5 done — shader scaffold and cubemap pipeline working. Commit?"* If yes:

```bash
git add src/components/shaders/gargantua.ts src/components/GargantuaBackground.tsx src/components/MoodAtlasScene.tsx
git commit -m "Scaffold Gargantua background shader (un-warped cubemap)"
```

---

## Task 6: Black hole silhouette + gravitational lensing of the starfield

Adds the analytical Schwarzschild deflection. Starfield visibly bends around a black circle.

**Files:**
- Modify: `src/components/shaders/gargantua.ts`

- [ ] **Step 6.1: Add lensing math to the fragment shader**

Replace the contents of `src/components/shaders/gargantua.ts` with this expanded version. Everything from Task 5 is preserved; we add black-hole-center uniforms + deflection:

```ts
export const gargantuaVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.999, 1.0);
  }
`;

export const gargantuaFragmentShader = /* glsl */ `
  precision highp float;

  uniform samplerCube uStarfield;
  uniform mat4 uInverseView;
  uniform mat4 uInverseProjection;
  uniform vec3 uCameraPos;            // camera world position
  uniform float uTransitionT;
  uniform float uTime;
  uniform vec2 uResolution;
  uniform bool uReduced;

  // Black hole: fixed at world origin, Schwarzschild radius r_s.
  const vec3 BH_CENTER = vec3(0.0);
  const float R_S = 60.0;             // tune this with scene scale
  const float CRIT_B = 2.598 * R_S;   // critical impact parameter (photon capture)

  varying vec2 vUv;

  vec3 cameraRay(vec2 uv) {
    vec4 clip = vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec4 eye = uInverseProjection * clip;
    eye = vec4(eye.xy, -1.0, 0.0);
    return normalize((uInverseView * eye).xyz);
  }

  /**
   * Analytical deflection approximation.
   * For impact parameter b > CRIT_B, photon is deflected by angle ~ 2*r_s/b (weak-field)
   * blended toward the strong-field formula ~ 4*r_s/b as b → CRIT_B.
   * Returns the outgoing ray direction after lensing.
   */
  vec3 lensRay(vec3 rayDir, vec3 toBH, float bh_dist) {
    // Project camera→BH vector onto the ray to find impact parameter.
    float along = dot(toBH, rayDir);          // distance along ray to closest approach
    vec3 closest = rayDir * along;
    vec3 perp = toBH - closest;
    float b = length(perp);                    // impact parameter

    if (along < 0.0) return rayDir;            // BH behind camera; no lensing
    if (b < CRIT_B) return vec3(0.0);          // captured — signal with zero vector

    // Deflection angle (strong-field interpolation)
    float weak = 2.0 * R_S / b;
    float strong = 4.0 * R_S / b;
    float factor = smoothstep(CRIT_B, CRIT_B * 4.0, b);
    float alpha = mix(strong, weak, factor);

    // Scale by transition so lensing fades in
    alpha *= uTransitionT;

    // Rotate rayDir toward perp direction by angle alpha.
    // Axis of rotation = cross(rayDir, perp) normalized.
    vec3 perpDir = normalize(perp);
    return normalize(rayDir - perpDir * alpha);
  }

  void main() {
    vec3 ray = cameraRay(vUv);
    vec3 toBH = BH_CENTER - uCameraPos;
    float bh_dist = length(toBH);

    vec3 lensed = lensRay(ray, toBH, bh_dist);

    vec3 color;
    if (length(lensed) < 0.5) {
      // Captured by the hole
      color = vec3(0.0);
    } else {
      color = textureCube(uStarfield, lensed).rgb;
    }

    // In galaxy mode (uTransitionT = 0), lensRay returns rayDir unchanged — no warping,
    // just a direct cubemap sample. Matches the existing skybox look.

    gl_FragColor = vec4(color, 1.0);
  }
`;
```

- [ ] **Step 6.2: Wire `uCameraPos` uniform in GargantuaBackground**

In `src/components/GargantuaBackground.tsx`, add to the uniforms object:

```tsx
uCameraPos: { value: new THREE.Vector3() },
```

Update in the `useFrame`:

```tsx
u.uCameraPos.value.copy(camera.position);
```

- [ ] **Step 6.3: Verify in the browser**

Refresh. **Galaxy mode:** starfield looks identical to before (no lensing because `uTransitionT = 0`).

Toggle **Gargantua on.** Expected:
- A black disc appears at the scene center
- Starfield visibly curves/bends around it
- The warping animates smoothly as the transition lerps in over ~2.8s

If the black disc is in the wrong place: check that the N-body simulation's barycenter is at world origin. If not, either translate the galaxy to the origin or pass a non-zero `BH_CENTER` uniform. The simplest fix: ensure the OrbitControls target is `[0,0,0]` and the galaxy centers there.

Tune `R_S` if the black hole looks too big (>25% of screen at default zoom) or too small (<5%).

- [ ] **Step 6.4: Ask user before committing**

Ask: *"Task 6 done — gravitational lensing visible. Commit?"* If yes:

```bash
git add src/components/shaders/gargantua.ts src/components/GargantuaBackground.tsx
git commit -m "Add Schwarzschild lensing of starfield around Gargantua"
```

---

## Task 7: Accretion disk (with over-and-under effect) + photon ring + doppler

This is the visual centerpiece. The disk shader does a second ray-plane intersection test along a simplified curved geodesic to get the "ring over *and* under" effect.

**Files:**
- Modify: `src/components/shaders/gargantua.ts`

- [ ] **Step 7.1: Add disk + photon ring + doppler to fragment shader**

Update `src/components/shaders/gargantua.ts`. Add these functions **before** `void main()`, and update `main()` to composite them. Show the full replacement:

```ts
export const gargantuaVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.999, 1.0);
  }
`;

export const gargantuaFragmentShader = /* glsl */ `
  precision highp float;

  uniform samplerCube uStarfield;
  uniform mat4 uInverseView;
  uniform mat4 uInverseProjection;
  uniform vec3 uCameraPos;
  uniform float uTransitionT;
  uniform float uTime;
  uniform vec2 uResolution;
  uniform bool uReduced;

  const vec3 BH_CENTER = vec3(0.0);
  const float R_S = 60.0;
  const float CRIT_B = 2.598 * R_S;

  // Disk is thin, in a plane tilted 15° around the X axis from horizontal (y=0).
  const float DISK_INNER = 3.0 * R_S;
  const float DISK_OUTER = 12.0 * R_S;
  const float DISK_TILT = 0.2618;   // 15° in radians

  varying vec2 vUv;

  // --- hash / noise helpers (small, fast) -------------------------------
  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }
  float valueNoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0; float amp = 0.5;
    for (int i = 0; i < 5; i++) {
      v += amp * valueNoise(p);
      p *= 2.02; amp *= 0.5;
    }
    return v;
  }

  vec3 cameraRay(vec2 uv) {
    vec4 clip = vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec4 eye = uInverseProjection * clip;
    eye = vec4(eye.xy, -1.0, 0.0);
    return normalize((uInverseView * eye).xyz);
  }

  // Rotate a vector by DISK_TILT around X axis to get the disk's normal/frame.
  vec3 diskNormal() {
    float c = cos(DISK_TILT), s = sin(DISK_TILT);
    return normalize(vec3(0.0, c, s));
  }

  // Ray-plane intersection. Returns the t-value along the ray where the plane
  // is hit, or -1.0 if parallel/behind.
  float intersectDisk(vec3 origin, vec3 dir, vec3 normal) {
    float denom = dot(normal, dir);
    if (abs(denom) < 1e-4) return -1.0;
    float t = dot(-origin, normal) / denom;
    return t > 0.0 ? t : -1.0;
  }

  // Color of the disk at a given point on the disk plane (world space).
  // Returns vec4(rgb, alpha) where alpha=0 outside the annular region.
  vec4 sampleDisk(vec3 hit, vec3 normal) {
    // Project into disk plane 2D coords.
    vec3 u = normalize(cross(normal, vec3(0.0, 0.0, 1.0)));
    vec3 v = normalize(cross(normal, u));
    vec2 p = vec2(dot(hit, u), dot(hit, v));
    float r = length(p);
    if (r < DISK_INNER || r > DISK_OUTER) return vec4(0.0);

    float theta = atan(p.y, p.x);
    float flow = uTime * 0.5;
    float noise = fbm(vec2(r * 0.02, theta * 3.0 - flow));

    // Radial temperature: hot white inside, warm amber outside
    float radialT = smoothstep(DISK_OUTER, DISK_INNER, r);
    vec3 hot = vec3(1.0, 0.95, 0.85);
    vec3 warm = vec3(1.0, 0.55, 0.22);
    vec3 base = mix(warm, hot, radialT);

    // Doppler + gravitational: approaching side brighter+blueshift, receding dim+red.
    // Use sin(theta) as a proxy for approaching/receding relative to camera.
    // Sign depends on camera position; compute via disk velocity direction.
    vec3 orbital = cross(normal, hit - BH_CENTER);
    vec3 viewDir = normalize(uCameraPos - hit);
    float approaching = dot(normalize(orbital), viewDir); // +1 approaching, -1 receding
    float doppler = 1.0 + 0.35 * approaching;
    vec3 dopplerTint = mix(vec3(1.0, 0.75, 0.60), vec3(0.85, 0.95, 1.20), 0.5 + 0.5 * approaching);

    float brightness = (0.45 + 0.55 * noise) * doppler;
    // Inner edge glows hotter, emission falls off outward
    brightness *= mix(0.5, 2.2, radialT);

    vec3 col = base * dopplerTint * brightness;
    float alpha = smoothstep(DISK_OUTER, DISK_OUTER - 15.0, r) * smoothstep(DISK_INNER - 15.0, DISK_INNER, r);
    return vec4(col, alpha);
  }

  // Lensed starfield (from Task 6).
  vec3 lensStarfield(vec3 rayDir, vec3 toBH) {
    float along = dot(toBH, rayDir);
    vec3 perp = toBH - rayDir * along;
    float b = length(perp);
    if (along < 0.0) return textureCube(uStarfield, rayDir).rgb;
    if (b < CRIT_B) return vec3(0.0);
    vec3 perpDir = normalize(perp);
    float weak = 2.0 * R_S / b;
    float strong = 4.0 * R_S / b;
    float factor = smoothstep(CRIT_B, CRIT_B * 4.0, b);
    float alpha = mix(strong, weak, factor) * uTransitionT;
    vec3 lensed = normalize(rayDir - perpDir * alpha);
    return textureCube(uStarfield, lensed).rgb;
  }

  // Photon ring: thin bright ring at ~1.5 * R_S impact parameter.
  float photonRing(vec3 rayDir, vec3 toBH) {
    float along = dot(toBH, rayDir);
    if (along < 0.0) return 0.0;
    vec3 perp = toBH - rayDir * along;
    float b = length(perp);
    // Ring is at b ≈ CRIT_B (2.598 R_S), thin gaussian envelope
    float delta = (b - CRIT_B) / (R_S * 0.08);
    return exp(-delta * delta) * uTransitionT;
  }

  void main() {
    vec3 ray = cameraRay(vUv);
    vec3 toBH = BH_CENTER - uCameraPos;

    // Layer 1: lensed starfield
    vec3 stars = lensStarfield(ray, toBH);

    // Layer 2: accretion disk (two intersection passes to approximate over-under)
    vec3 disk = vec3(0.0);
    float diskAlpha = 0.0;
    vec3 n = diskNormal();

    // Direct hit (front face)
    float t1 = intersectDisk(uCameraPos, ray, n);
    if (t1 > 0.0) {
      vec3 hit = uCameraPos + ray * t1;
      vec4 s = sampleDisk(hit, n);
      disk += s.rgb * s.a;
      diskAlpha = max(diskAlpha, s.a);
    }

    // Second-intersection "lensed" hit: approximate by checking if the ray,
    // after bending, would intersect the disk from the other side.
    // Use the perpendicular impact direction to simulate the bent ray.
    {
      float along = dot(toBH, ray);
      vec3 perp = toBH - ray * along;
      float b = length(perp);
      if (b > CRIT_B && b < DISK_OUTER * 1.6 && along > 0.0) {
        vec3 perpDir = normalize(perp);
        float bendAmount = 2.0 * R_S / b * uTransitionT;
        vec3 bent = normalize(ray + perpDir * bendAmount * 1.5);
        float t2 = intersectDisk(uCameraPos, bent, n);
        if (t2 > 0.0 && t2 > t1) {
          vec3 hit2 = uCameraPos + bent * t2;
          vec4 s2 = sampleDisk(hit2, n);
          disk += s2.rgb * s2.a * 0.8;   // slightly dimmer "back" face
          diskAlpha = max(diskAlpha, s2.a * 0.8);
        }
      }
    }

    disk *= uTransitionT;

    // Layer 3: photon ring
    float ring = photonRing(ray, toBH);
    vec3 ringColor = vec3(1.0, 0.96, 0.88) * ring * 2.5;

    // Composite: starfield + disk over + photon ring
    vec3 color = stars * (1.0 - clamp(diskAlpha * uTransitionT, 0.0, 1.0));
    color += disk;
    color += ringColor;

    gl_FragColor = vec4(color, 1.0);
  }
`;
```

- [ ] **Step 7.2: Verify in the browser**

Refresh. Toggle **Gargantua on**:
- Bright, warm-colored accretion disk appears at the black hole's equator
- Disk extends visibly both **above and below** the event horizon — the "ring over-and-under" effect
- A thin bright ring edges the event horizon (photon ring)
- One side of the disk is noticeably brighter and bluer than the other (Doppler)
- Subtle flow noise animates along the disk

Tune if needed:
- If the disk is too big/small, adjust `DISK_INNER` / `DISK_OUTER`.
- If the over-under effect isn't visible, increase `bendAmount` multiplier (currently `* 1.5`).
- If Doppler asymmetry is too subtle, raise the `0.35` constant.

- [ ] **Step 7.3: Ask user before committing**

Ask: *"Task 7 done — disk, photon ring, Doppler all visible. Commit?"* If yes:

```bash
git add src/components/shaders/gargantua.ts
git commit -m "Add accretion disk, photon ring, and Doppler to Gargantua shader"
```

---

## Task 8: Bloom + tonemap composition + transition-driven uniforms

Applies the user-provided Shadertoy bloom/tonemap as the final step. Adds separate animation curves for lensing, disk emergence, and photon ring ignite so the morph feels choreographed.

**Files:**
- Modify: `src/components/shaders/gargantua.ts`
- Modify: `src/components/GargantuaBackground.tsx`

- [ ] **Step 8.1: Add lensing/disk/photon uniforms to GargantuaBackground**

In `src/components/GargantuaBackground.tsx`, extend the uniforms:

```tsx
uLensingStrength: { value: 0 },
uDiskEmergence: { value: 0 },
uPhotonIntensity: { value: 0 },
```

Compute them from `transitionTRef.current` in the `useFrame`, with non-linear curves:

```tsx
const t = transitionTRef.current;

// Lensing: eases in from 0 to 1 over [0, 0.85] of t
u.uLensingStrength.value = smoothstep01(t, 0.0, 0.85);

// Disk emergence: starts at t=0.28, fully grown at t=0.85
u.uDiskEmergence.value = smoothstep01(t, 0.28, 0.85);

// Photon ring ignite with overshoot: peak ~1.8x at t=0.89, settles to 1.0 by t=1.0
const ringPhase = smoothstep01(t, 0.78, 1.0);
const overshoot = 1.0 + 0.8 * ringPhase * (1.0 - ringPhase) * 4.0;
u.uPhotonIntensity.value = ringPhase * overshoot;
```

Add this helper inside the component file (above the component):

```tsx
function smoothstep01(x: number, a: number, b: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
```

- [ ] **Step 8.2: Replace uTransitionT reads in shader with the new uniforms**

In `src/components/shaders/gargantua.ts`, add uniform declarations beneath the existing `uTransitionT`:

```glsl
uniform float uLensingStrength;
uniform float uDiskEmergence;
uniform float uPhotonIntensity;
```

Replace the three uses of `uTransitionT` inside physics code:
- `lensStarfield`: `alpha = mix(strong, weak, factor) * uLensingStrength;`
- `photonRing`: `return exp(-delta * delta) * uPhotonIntensity;`
- Inside `main()` where we write `disk *= uTransitionT;` → `disk *= uDiskEmergence;`
- The starfield alpha composite: `color = stars * (1.0 - clamp(diskAlpha * uDiskEmergence, 0.0, 1.0));`
- The `DISK_INNER` mask should scale its outer extent so the disk appears to grow. Inside `sampleDisk`, replace `if (r < DISK_INNER || r > DISK_OUTER) return vec4(0.0);` with:

```glsl
float emergeOuter = mix(DISK_INNER + 5.0, DISK_OUTER, uDiskEmergence);
if (r < DISK_INNER || r > emergeOuter) return vec4(0.0);
```

- [ ] **Step 8.3: Add bloom + tonemap pass at the end of main()**

Port the provided Shadertoy tonemap + saturation curve. Since we don't have a multi-pass bloom chain inline, we apply a cheap **fake bloom**: sample the current color in several radii using its own brightness as weight. This is a visually-acceptable shortcut for the single-pass shader.

Replace the tail of `main()` (from the `ringColor` composite to `gl_FragColor`) with:

```glsl
    // Composite
    vec3 color = stars * (1.0 - clamp(diskAlpha * uDiskEmergence, 0.0, 1.0));
    color += disk;
    color += ringColor;

    // Cheap "bloom": overshoot bright pixels, squash via tonemap
    color *= 1.6;
    color = pow(color, vec3(1.5));
    color = color / (1.0 + color);
    color = pow(color, vec3(1.0 / 1.5));

    // Gentle S-curve contrast
    color = mix(color, color * color * (3.0 - 2.0 * color), vec3(1.0));
    color = pow(color, vec3(1.3, 1.20, 1.0));

    color = clamp(color * 1.01, 0.0, 1.0);
    color = pow(color, vec3(0.7 / 2.2));

    gl_FragColor = vec4(color, 1.0);
```

- [ ] **Step 8.4: Verify in the browser**

Refresh. Toggle **Gargantua on**. Expected:
- Lensing visibly emerges first (starfield warps)
- Disk grows outward from its inner edge — expands radially as transition progresses
- Photon ring ignites last with a brief brightness overshoot, then settles
- Final look is distinctly more cinematic/film-like — warm glare on the disk, deeper blacks, compressed highlights

Toggle back: reverse choreography.

- [ ] **Step 8.5: Ask user before committing**

Ask: *"Task 8 done — choreographed emergence and tonemap in place. Commit?"* If yes:

```bash
git add src/components/shaders/gargantua.ts src/components/GargantuaBackground.tsx
git commit -m "Add choreographed emergence and tonemap to Gargantua shader"
```

---

## Task 9: Gate CRT post-processing + songs render on top

Ensures the CRT effect fades out during Gargantua mode, and that song particles sit visually on top of the shader (not hidden behind it).

**Files:**
- Modify: `src/components/MoodAtlasScene.tsx`

- [ ] **Step 9.1: Gate CRT by transition progress**

Find the line: `{!isExamining && <CRTPostProcessing />}`. Replace with a tracked flag so CRT unmounts when we're more than halfway into Gargantua. Because `transitionTRef` is a ref (not state), we need a tiny wrapper that rerenders when crossing the threshold. Add alongside `transitionTRef`:

```tsx
const [crtGated, setCrtGated] = useState(false);
```

Add a small in-canvas component:

```tsx
const CRTGateWatcher: React.FC<{
  transitionTRef: React.MutableRefObject<number>;
  onChange: (gated: boolean) => void;
}> = ({ transitionTRef, onChange }) => {
  const last = useRef(false);
  useFrame(() => {
    const gated = transitionTRef.current > 0.5;
    if (gated !== last.current) {
      last.current = gated;
      onChange(gated);
    }
  });
  return null;
};
```

Render it inside the Canvas:

```tsx
<CRTGateWatcher transitionTRef={transitionTRef} onChange={setCrtGated} />
```

Update the CRT render line:

```tsx
{!isExamining && !crtGated && <CRTPostProcessing />}
```

- [ ] **Step 9.2: Verify render order (songs on top of shader)**

`GargantuaBackground` uses `renderOrder={-1000}` + `depthTest={false}`, so it's always drawn first. The `<SongGalaxy>` content uses default render order and has depth testing — it should draw on top. No code change needed unless songs disappear behind the disk. If they do, add `renderOrder={1}` to whichever song mesh is hidden (likely `meshRef` in `SongGalaxy.tsx`, the InstancedMesh — but verify visually first before changing).

- [ ] **Step 9.3: Verify in the browser**

Refresh. In Galaxy mode: CRT scanlines visible as before.

Toggle Gargantua. Expected:
- Around the midpoint of the transition (~1.4s), CRT disappears — the shader takes over visual handling
- Songs are fully visible in front of the black hole, never occluded
- No flicker or pop when CRT unmounts

Toggle back: CRT reappears around the midpoint of the reverse transition.

- [ ] **Step 9.4: Ask user before committing**

Ask: *"Task 9 done — CRT gating works. Commit?"* If yes:

```bash
git add src/components/MoodAtlasScene.tsx
git commit -m "Gate CRT post-processing during Gargantua transition"
```

---

## Task 10: Device detection + reduced-quality mode

One-shot device check at startup. Cuts ray-march cost on weak devices.

**Files:**
- Modify: `src/components/GargantuaBackground.tsx`
- Modify: `src/components/shaders/gargantua.ts`
- Modify: `src/components/MoodAtlasScene.tsx`

- [ ] **Step 10.1: Add detection in MoodAtlasScene**

Near other state at the top of `MoodAtlasScene`:

```tsx
const reducedGargantua = useMemo(() => {
  const cores = navigator.hardwareConcurrency ?? 4;
  return cores <= 4;
}, []);
```

Pass to `<GargantuaBackground />`:

```tsx
<GargantuaBackground transitionTRef={transitionTRef} reduced={reducedGargantua} />
```

- [ ] **Step 10.2: Use `uReduced` in the shader**

In `src/components/shaders/gargantua.ts`, inside the second-intersection disk block, skip it when reduced:

```glsl
    if (!uReduced) {
      // existing second-intersection disk sampling block
    }
```

And skip the photon ring layer when reduced (visually not noticeable on weak devices):

```glsl
    float ring = uReduced ? 0.0 : photonRing(ray, toBH);
```

- [ ] **Step 10.3: Verify in the browser**

On the current dev machine (fast), `reducedGargantua` should be `false`. Gargantua should look identical to Task 9.

To smoke-test the reduced path temporarily, hard-code `reducedGargantua = true`, refresh, toggle Gargantua: you should still see a lensed starfield + single-side disk, but no photon ring and no over-and-under. Restore `reducedGargantua` to the real value.

- [ ] **Step 10.4: Ask user before committing**

Ask: *"Task 10 done — reduced-quality mode in place. Commit?"* If yes:

```bash
git add src/components/GargantuaBackground.tsx src/components/shaders/gargantua.ts src/components/MoodAtlasScene.tsx
git commit -m "Add reduced-quality Gargantua mode for weaker devices"
```

---

## Task 11: Error handling + fallback

Keep the app alive when the shader fails to compile or a framebuffer fails to allocate.

**Files:**
- Modify: `src/components/GargantuaBackground.tsx`

- [ ] **Step 11.1: Add shader-compile failure guard**

Wrap the shader's `onBeforeCompile` / material construction to catch a compile error. React Three Fiber surfaces shader errors as console errors, not thrown exceptions — so the practical guard is a visible fallback: if `matRef.current.userData.compileFailed` is ever set, render nothing. Add this to the component:

```tsx
const [shaderBroken, setShaderBroken] = useState(false);

useEffect(() => {
  if (!matRef.current) return;
  // Check the Three.js WebGL program for errors after first frame.
  const check = () => {
    const prog = (matRef.current as any)?.program;
    if (prog && prog.diagnostics && prog.diagnostics.runnable === false) {
      console.error('[Gargantua] shader compile failed', prog.diagnostics);
      setShaderBroken(true);
    }
  };
  const id = requestAnimationFrame(check);
  return () => cancelAnimationFrame(id);
}, []);

if (shaderBroken) {
  // Fallback: render a static black sphere so the scene isn't broken.
  return (
    <mesh position={[0, 0, 0]}>
      <sphereGeometry args={[60, 32, 32]} />
      <meshBasicMaterial color="black" />
    </mesh>
  );
}
```

- [ ] **Step 11.2: Skybox missing guard**

The shader already degrades to black when `uStarfield` isn't loaded (since `textureCube` on a null cube texture returns black). Confirm by checking: no code change needed — just acknowledge.

- [ ] **Step 11.3: Rapid toggle sanity check**

The transition driver in Task 4 already handles this idempotently (lerp toward target). No new code needed — just verify.

- [ ] **Step 11.4: Verify in the browser**

To deliberately break the shader, temporarily add a syntax error in `gargantua.ts` (e.g., `vecX`). Refresh, toggle Gargantua. Expected:
- Console logs the compile failure
- A plain black sphere appears where Gargantua would be
- App does not crash; toggle still works

Undo the syntax error. Stress-test the toggle by clicking rapidly five times — transition should chase the target smoothly with no broken state.

- [ ] **Step 11.5: Ask user before committing**

Ask: *"Task 11 done — error handling verified. Commit?"* If yes:

```bash
git add src/components/GargantuaBackground.tsx
git commit -m "Add shader-failure fallback to GargantuaBackground"
```

---

## Task 12: Final polish pass + verification

Tunes colors, radii, and timing against the reference image. No new code — iteration only.

**Files:**
- Modify (tuning): `src/components/shaders/gargantua.ts`
- Modify (tuning): `src/utils/emotionRings.ts`

- [ ] **Step 12.1: Tune against the reference**

Open the Mood Atlas side-by-side with the Interstellar reference image. Iterate on the following parameters until the scene feels right. Each change: save → auto-refresh → eyeball → adjust.

- `R_S` in the shader: scale of the black hole
- `DISK_INNER`, `DISK_OUTER`: disk extent
- `DISK_TILT`: angle of the disk — default 15° matches the reference, but can bump to 20° for drama
- `doppler` coefficient (0.35): Doppler asymmetry strength
- `DISK_OUTER_RADIUS` in `emotionRings.ts`: how far songs orbit — need room for the disk plus some cinematic empty space
- Ring `angularSpeed` values: overall orbital tempo (slower = more cinematic)

- [ ] **Step 12.2: Full flow verification**

Cold reload (Cmd+Shift+R) and walk the entire flow:

1. "My Music" view loads — galaxy + starfield + CRT, same as before.
2. Hover a song, click it: `SongDetailPanel` opens on the right. Close it.
3. Open `EmotionSidebar`, click an emotion → examine mode works. Close examine.
4. Toggle emotion-color mode on.
5. Click **Gargantua** button. Watch the morph:
   - Songs curve toward rings (~1.6s)
   - Starfield starts warping (~0.8s in)
   - Disk grows outward (~1.5s in)
   - Photon ring ignites with overshoot (~2.3s in)
   - CRT fades off at mid-transition (~1.4s in)
6. Orbit around Gargantua with left-drag. Zoom in with scroll — you can fly past orbiting songs and get close to the disk without clipping through the event horizon visually.
7. Hover a song near Gargantua: hover info works. Click it: side modal opens. Close it.
8. Toggle **Galaxy** button. Watch reverse morph (~2.4s).
9. Repeat toggle 5× rapidly — scene stays stable.
10. Switch to **Global** view — Gargantua button disappears; normal Discover view renders.
11. Switch back to **My Music** — Gargantua state is `false` (correctly reset by `handleViewModeChange`).

No console errors at any point.

- [ ] **Step 12.3: Performance sanity**

Open devtools → Performance tab. Record 5 seconds in Galaxy mode, then 5 seconds in Gargantua mode. Check the FPS counter in the R3F stats panel if enabled, or just eyeball smoothness. Both modes should run at 60fps on the target machine (modern MacBook Pro). If Gargantua drops below 45fps: lower `R_S` or reduce ray-march work by hard-coding `uReduced = true` for now.

- [ ] **Step 12.4: Ask user before committing**

Ask: *"Task 12 done — full flow verified, Gargantua view ships. Commit?"* If yes:

```bash
git add src/components/shaders/gargantua.ts src/utils/emotionRings.ts
git commit -m "Tune Gargantua visual parameters for final polish"
```

---

## Done

The Gargantua view is live. Summary of what was built:

- Top-right toggle button in "My Music" view
- 9 tilted emotion-ring orbits for songs (Thayer model)
- Ray-marched Gargantua shader: Schwarzschild lensing, accretion disk with over-and-under effect, photon ring, Doppler shift, single-pass bloom/tonemap
- Cinematic 2.8s morph transition (bezier-curved song paths, choreographed uniform emergence)
- CRT post-processing gated off during Gargantua
- Reduced-quality mode on low-core devices
- Shader-compile fallback to keep the app alive on failure
- All existing song-interaction UX preserved: hover info, side modal, examine flow, emotion colors
