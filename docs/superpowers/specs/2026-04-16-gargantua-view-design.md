# Gargantua View — Design Spec

**Date:** 2026-04-16
**Status:** Approved, ready for implementation plan
**Scope:** Mood Atlas Personal ("My Music") view — add a toggleable Gargantua (Interstellar-style black hole) sub-mode with full gravitational lensing, accretion disk rendering, and emotion-based orbital song arrangement.

---

## 1. Goal

Add a cinematic "Gargantua view" that a user toggles from inside the "My Music" tab. When enabled, the scene transforms: songs leave their N-body galaxy and morph into 9 tilted orbital rings (one per Thayer-model emotion) around a fully lensed, ray-marched black hole. The transition between galaxy and Gargantua modes is a choreographed ~2.8s morph. Purpose is portfolio-grade visual impact while preserving all existing song-interaction UX (hover, click, side detail panel, examine flow, emotion colors).

## 2. Architecture

### Toggle UX

- Button in the top-right button row of the `Header`, placed next to `Reset View`.
- Icon: circle-with-ring (Gargantua silhouette). Label: toggles between "Gargantua" and "Galaxy" depending on current mode.
- Only rendered when `viewMode === 'personal'` and `!examineMode`.
- State `gargantua: boolean` lifted to `App.tsx` (common parent of `Header` and `MoodAtlasScene`), passed down as props.

### Two sub-modes of the same scene

| | Galaxy mode (default) | Gargantua mode |
|---|---|---|
| Song motion | N-body sim (existing `SongGalaxy`) | Deterministic Kepler orbits on 9 emotion rings |
| Background | Starfield cubemap skybox | Ray-marched Gargantua shader (lenses the starfield) |
| Post | CRT effect active | CRT gated off; shader handles bloom/tonemap |
| Camera | OrbitControls, unchanged | OrbitControls, unchanged (identical gestures) |

### Song-interaction UX (unchanged in both modes)

- Hover info in bottom-left
- Click opens `SongDetailPanel` side modal
- "Examine" emotion flow from `EmotionSidebar`
- Emotion color toggle
- Reset View button

## 3. The Gargantua shader

Fullscreen fragment shader, runs before songs are composited. Three ray-marching layers summed into HDR, then a final bloom + tonemap pass.

### Layer 1 — Lensed starfield

Per pixel, compute the camera ray, deflect it around a Schwarzschild black hole using an analytical geodesic approximation (cheaper than numerical integration; visually indistinguishable at screen scale). Rays that escape sample the existing starfield cubemap at their warped exit direction. Rays with impact parameter below ~2.6 Schwarzschild radii (`r_s`) fall into the hole and render black.

### Layer 2 — Accretion disk

Thin equatorial disk, tilted ~15° off the camera-up axis (matches reference framing from Interstellar still).

- Each geodesic ray tested for disk intersection — may hit **once, twice, or zero times** as it curves. The double-intersection case is what produces the iconic "ring over *and* under" effect.
- Color model:
  - Procedural domain-warped flow noise for wispy filament detail
  - Temperature gradient radially (hot white inner → warm amber outer)
  - Doppler shift: approaching side brightened + blue-shifted; receding dimmed + red-shifted
  - Gravitational redshift as rays escape the well

### Layer 3 — Photon ring

Thin ultra-bright, nearly achromatic ring at the innermost stable photon orbit (~1.5 r_s). Defines Gargantua's silhouette edge.

### Final composition

The three HDR layers sum, then the bloom + tonemap pass from the user-provided Shadertoy reference runs as the last step. Multi-octave bloom pulls the disk's glare to match the reference image.

## 4. Song behavior during Gargantua mode

### Arrangement — Emotion Rings (Option 3a)

Songs cluster into **9 tilted orbital rings**, one per Thayer primary emotion (Happy, Energetic, Angry, Excited, Romantic, Melancholic, Peaceful, Calm, Sad).

Each ring config:
- Unique tilt axis + angle (rings interlock like a gyroscope)
- When emotion-color toggle is on, all songs on that ring share its emotion color
- Orbit radius *within* a ring scales with song energy
- Kepler-style angular speed: inner orbits faster, outer slower
- All ring radii bounded to sit outside the accretion disk's outer radius

### Interaction

All existing UX preserved: hover info, click → `SongDetailPanel`, pulse/glow on hover, examine flow, emotion color toggle, Reset View.

## 5. Transition animation

Master clock `t: 0 → 1` over ~2.8s drives all uniforms and song positions. Easing: cubic ease-in-out for motion, sharper curves for emission ignition.

### Galaxy → Gargantua

| Time (s) | Event |
|---|---|
| 0.00 – 0.40 | N-body physics damping factor ramps to 0 (sim halts). |
| 0.30 – 1.60 | Songs curve along quadratic-bezier paths from N-body position → ring-orbit target. Bezier midpoint biased toward Gargantua's center (songs arc inward before settling). Inner rings arrive first, outer last — staggered feel. |
| 0.80 – 2.40 | Gargantua shader emerges: `uLensingStrength` 0→1; `uDiskEmergence` 0→1 (inner edge forms first, expands outward). |
| 2.20 – 2.80 | Photon ring ignites with brightness overshoot (peak 1.8× at t=2.5s, settles to 1.0× by 2.8s). |
| 2.40 – 2.80 | CRT post-processing fades out. |
| 2.80 | Kepler orbital motion steady. |

### Gargantua → Galaxy (~2.4s, not a straight reverse)

| Time (s) | Event |
|---|---|
| 0.00 – 0.20 | Photon ring snuffs. |
| 0.20 – 1.00 | Disk + lensing release (uniforms 1→0). |
| 0.40 – 2.00 | Songs release ring orbits, stream back toward N-body starting positions. |
| 1.80 | N-body physics resumes. |
| 1.80 – 2.40 | CRT fades back in. |

### Transition driver

`useFrame` hook in `MoodAtlasScene` lerps a `transitionT` ref toward 0 or 1 based on the `gargantua` toggle. Idempotent — rapid toggles just change direction mid-flight; no torn state. No external animation library needed.

## 6. File structure

### New files

```
src/components/
├── GargantuaBackground.tsx      R3F component; fullscreen quad with
│                                 ShaderMaterial. Holds uniforms, feeds
│                                 camera matrices, samples starfield cubemap.
└── shaders/
    └── gargantua.ts              GLSL source strings (vert + frag).
                                  Layers: lensed starfield → disk → photon
                                  ring. Final bloom/tonemap pass
                                  adapted from provided Shadertoy code.

src/utils/
└── emotionRings.ts               Defines 9 ring configs:
                                  { emotion, axis: Vec3, tilt: number, color: string }
                                  + computeRingOrbitPosition(
                                      song, ringIndex, indexInRing,
                                      ringLength, time
                                    ): Vec3
```

### Modified files

- **`Header.tsx`** — add Gargantua toggle button (next to Reset View). Render-gated by `viewMode === 'personal' && !examineMode`. New props: `gargantuaActive`, `onGargantuaToggle`.
- **`App.tsx`** — new `gargantua` state. Threaded to `Header` and `MoodAtlasScene`.
- **`MoodAtlasScene.tsx`** — accept `gargantua` prop. Drive `transitionT` ref in a `useFrame`. Pass `gargantua` + `transitionT` to `SongGalaxy`. Gate `<CRTPostProcessing />` off when `transitionT > 0.5`.
  - **Background ownership split by view mode:**
    - Personal mode: mount `<GargantuaBackground />` (not `<StarfieldSkybox />`). The Gargantua shader owns the background — at `transitionT = 0` it draws an un-warped cubemap sample (cheap, no ray-march), and as `transitionT` rises the lensing + disk + photon ring layers progressively engage. Continuous visual with no hand-off seam.
    - Discover mode: mount `<StarfieldSkybox />` as today.
    - Examine mode (either personal or city): neither — solid emotion-color background.
- **`SongGalaxy.tsx`** — receive `gargantua: boolean` and `transitionT: number`. Per frame: compute N-body position and ring-target position, lerp by `transitionT`. Bezier curvature added via tangent perturbation. N-body damping factor = `1 - transitionT`. Hover/click handlers untouched.

## 7. Performance

- Shader at 0.75× canvas resolution, upscaled bilinear.
- Ray-march step cap 64; early-exit for pixels with clearly-non-grazing impact parameter (drops to ~32 effective).
- Disk layer skips ray-marching for pixels whose ray can't possibly hit the equatorial plane.
- Framebuffer chain:
  ```
  Canvas → offscreen HDR target →
    Gargantua shader (reads starfield cubemap, writes HDR) →
    Bloom/tonemap composite →
    Final canvas → songs + HUD composited on top (un-lensed)
  ```
- Songs render *after* the shader composite → hover/click hitboxes align with un-warped screen positions. Intentional design decision per Section 2 of the spec.

### Device detection (one-shot at startup)

Check `navigator.hardwareConcurrency` and WebGL fragment-shader limits. On weak devices (≤4 cores or integrated-GPU signals), set `reducedGargantua = true`:
- 32 ray steps
- 0.5× resolution
- Skip photon ring layer

No runtime quality switching (avoids pop-in).

## 8. Failure modes

| Failure | Handling |
|---|---|
| Shader compile error | Component renders nothing; console-logged. Toggle still works; black circle placeholder shown. Non-fatal. |
| Framebuffer allocation failure | Caught around render-target creation; falls back to no-lensing path (black sphere + billboard disk texture). Never broken. |
| Skybox not loaded yet | Lensing shader checks cubemap availability; samples dim solid color if missing. |
| Rapid toggle-spam | Transition driver is idempotent; `transitionT` changes direction mid-flight. No torn state. |

## 9. Out of scope (intentional cuts)

- Sound design
- Song-specific lensing reactions (too expensive)
- Accurate Kerr (rotating) black hole math — Schwarzschild looks identical at screen scale, ~10× simpler
- Disk temperature from song BPM — muddies the visual
- Mobile-dedicated path — respects `reducedGargantua` but no separate scene

## 10. Approval

- Sections 1–6 reviewed and approved by user 2026-04-16
- Song-click UX (side modal, examine flow, emotion colors) explicitly preserved per user
- Ready for implementation plan (next step: `superpowers:writing-plans`)
