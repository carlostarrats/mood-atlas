import React, { useRef, useMemo, useCallback, useEffect } from 'react';
import { useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { Song, emotionColors, getNodeSize } from '@/data/mockSongs';
import { assignSongsToRings, computeRingOrbitPosition } from '@/utils/emotionRings';
import { CursorWake, createCursorState, trackCursor, endCursorFrame } from '@/utils/cursorWake';

// Scratch vectors for ring-blend math (hoisted to avoid per-frame allocation).
const _galaxyPos = new THREE.Vector3();
const _ringPos = new THREE.Vector3();
const _ringPos2 = new THREE.Vector3();

// Spatial liquid: near the black hole, songs stop being dots and melt into
// one another like paint swirling down a drain. Each song splats a soft blob
// of "ink" (plus one smeared behind it along its orbit) into an offscreen
// buffer; a full-screen pass then thresholds that ink, so overlapping blobs
// fuse into single organic shapes with soft edges (metaballs). Far from the
// hole the weight is zero and songs stay ordinary dots.
const LIQUID_PER_SONG = 2;
const _prevClearColor = new THREE.Color();
const inkVert = `
  attribute float aSize;
  attribute float aWeight;
  varying vec3 vColor;
  varying float vWeight;
  uniform float uFocal;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = min(aSize * uFocal / max(1.0, -mv.z), 160.0);
    vColor = color;
    vWeight = aWeight;
  }
`;
const inkFrag = `
  varying vec3 vColor;
  varying float vWeight;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float d2 = dot(q, q) * 4.0;
    if (d2 > 1.0 || vWeight < 0.001) discard;
    float w = (1.0 - d2) * (1.0 - d2) * vWeight; // smooth falloff, sums well
    gl_FragColor = vec4(vColor * w, w);
  }
`;
const liquidVert = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const liquidFrag = `
  uniform sampler2D uInk;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    // Light 5-tap blur so merged edges stay soft rather than pixel-sharp.
    vec4 t = texture2D(uInk, vUv) * 0.4
      + texture2D(uInk, vUv + vec2(uTexel.x, 0.0)) * 0.15
      + texture2D(uInk, vUv - vec2(uTexel.x, 0.0)) * 0.15
      + texture2D(uInk, vUv + vec2(0.0, uTexel.y)) * 0.15
      + texture2D(uInk, vUv - vec2(0.0, uTexel.y)) * 0.15;
    float ink = t.a;
    if (ink < 0.05) discard;
    vec3 col = t.rgb / max(ink, 1e-4);
    // Threshold the summed ink: separate blobs fuse once they overlap.
    float body = smoothstep(0.32, 0.62, ink);
    // Slightly deeper color where lots of ink pools, like thick paint.
    col *= 0.9 + 0.18 * smoothstep(0.6, 2.0, ink);
    gl_FragColor = vec4(col, body * 0.75);
  }
`;
const _finalPos = new THREE.Vector3();
const _bezierMid = new THREE.Vector3();
const _bezierA = new THREE.Vector3();
const _bezierB = new THREE.Vector3();
const _occToSong = new THREE.Vector3();
const _occToBH = new THREE.Vector3();
const _scaleVec = new THREE.Vector3();
const _stretchQ = new THREE.Quaternion();
const _stretchDir = new THREE.Vector3();
const _xAxis = new THREE.Vector3(1, 0, 0);
const _ringQ = new THREE.Quaternion();

// ══════════════════════════════════════════════════════════════════════
// Faithful port of andrewdcampbell/galaxy-sim
// N-body gravity, Verlet integration, 3 particle layers
// ══════════════════════════════════════════════════════════════════════

// ── Physics constants (from init.js) ────────────────────────────────

const LIGHT_YEAR = 9.4607e15;
const MILKY_WAY_DIAMETER = 140_000 * LIGHT_YEAR;
const UNIVERSE_SCALE = 1000 / MILKY_WAY_DIAMETER;
const UNIVERSE_SCALE_RECIP = 1 / UNIVERSE_SCALE;
const G = 6.673e-11;
const GRAVITY_EPSILON = 3e19;
const TYPICAL_STAR_MASS = 2e30;
const BLACK_HOLE_MASS = TYPICAL_STAR_MASS * 7000;
const NUM_BLACKHOLES = 1;

const BODYCOUNT = 500;        // gravitational attractors (large stars)
const BODYCOUNT_VFX = 20000;  // small background stars
const BODYCOUNT_GAS = 450;    // gas clouds

// ── Body class with Verlet integration (from gravity.js) ────────────

class Body {
  mass: number;
  invMass: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  force: THREE.Vector3;
  prevForce: THREE.Vector3;

  constructor(mass: number, position: THREE.Vector3, velocity: THREE.Vector3) {
    this.mass = mass;
    this.invMass = 1 / mass;
    this.position = position;
    this.velocity = velocity;
    this.force = new THREE.Vector3();
    this.prevForce = new THREE.Vector3();
  }
}

function verletPositionStep(bodies: Body[], dt: number) {
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const af = b.invMass * dt * 0.5;
    const vx = b.velocity.x + b.force.x * af;
    const vy = b.velocity.y + b.force.y * af;
    const vz = b.velocity.z + b.force.z * af;
    b.position.x += vx * dt;
    b.position.y += vy * dt;
    b.position.z += vz * dt;
    b.prevForce.copy(b.force);
  }
}

function verletAccelerationStep(bodies: Body[], dt: number) {
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const af = b.invMass * dt * 0.5;
    b.velocity.x += (b.force.x + b.prevForce.x) * af;
    b.velocity.y += (b.force.y + b.prevForce.y) * af;
    b.velocity.z += (b.force.z + b.prevForce.z) * af;
    b.prevForce.copy(b.force);
    b.force.set(0, 0, 0);
  }
}

function flattenToDisk(bodies: Body[]) {
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (Math.abs(b.position.y) > 100 &&
      ((b.position.y > 0 && b.velocity.y > 0) ||
       (b.position.y < 0 && b.velocity.y < 0))) {
      b.velocity.y /= 2;
    }
  }
}

// ── Gravity applicator (from gravity.js) ────────────────────────────

function createGravityApplicator(attracted: Body[], attracting: Body[], numBlackholes: number, bodycount: number) {
  const isSelf = attracted === attracting;
  const pairForces = attracted.map(() => new THREE.Vector3());
  let currentIdx = 0;
  const tmp = new THREE.Vector3();

  return {
    updateForces(countPerFrame: number, gConst: number) {
      const epsSqr = GRAVITY_EPSILON * GRAVITY_EPSILON;

      // Black hole forces on all attracted bodies
      for (let i = 0; i < attracted.length; i++) {
        for (let j = 0; j < numBlackholes; j++) {
          if (isSelf && i === j) continue;
          const b1 = attracted[i];
          const b2 = attracting[j];
          const sqrDist = b1.position.distanceToSquared(b2.position) * UNIVERSE_SCALE_RECIP * UNIVERSE_SCALE_RECIP;
          const dist = Math.sqrt(sqrDist);
          let force = gConst * b1.mass * b2.mass / Math.pow(sqrDist + epsSqr, 1.5);
          force += 4e-20 * gConst * (b1.mass * b2.mass / dist);
          tmp.subVectors(b2.position, b1.position).normalize().multiplyScalar(force);
          b1.force.add(tmp);
        }
      }

      // Pairwise star forces (subset per frame)
      for (let n = 0; n < countPerFrame; n++) {
        currentIdx = (currentIdx + 1) % attracted.length;
        const b1 = attracted[currentIdx];
        const pf = pairForces[currentIdx];
        pf.set(0, 0, 0);
        for (let j = numBlackholes; j < bodycount; j++) {
          if (isSelf && j === currentIdx) continue;
          const b2 = attracting[j];
          const sqrDist = b1.position.distanceToSquared(b2.position) * UNIVERSE_SCALE_RECIP * UNIVERSE_SCALE_RECIP;
          const force = gConst * b1.mass * b2.mass / Math.pow(sqrDist + epsSqr, 1.5);
          tmp.subVectors(b2.position, b1.position).normalize().multiplyScalar(force);
          pf.add(tmp);
        }
      }

      // Apply pair forces
      for (let i = 0; i < attracted.length; i++) {
        attracted[i].force.add(pairForces[i]);
      }
    }
  };
}

// ── Create gravity system (from gravity.js createGravitySystem) ─────

function createGravitySystem(count: number, typicalMass: number, numBlackholes: number, bhPositions: THREE.Vector3[]): Body[] {
  const bodies: Body[] = [];
  const side = 4300;
  const typicalStarSpeed = 0.8 * 7e10 * UNIVERSE_SCALE;

  for (let p = 0; p < count; p++) {
    let angle = Math.PI * 2 * Math.random();
    angle += 0.10 * Math.sin(angle * Math.PI * 2);

    if (p < numBlackholes) {
      // Black hole at center
      bodies.push(new Body(BLACK_HOLE_MASS, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0)));
    } else {
      const dist = side * 0.5 * Math.random();
      const mass = typicalMass * 2 * Math.random() * Math.random();
      const pX = dist * Math.cos(angle);
      const pY = (Math.random() - 0.5) * (side - dist) * 0.7;
      const pZ = dist * Math.sin(angle);

      let bhPos: THREE.Vector3;
      if (numBlackholes > 0) {
        bhPos = bodies[0].position;
      } else {
        const idx = Math.floor(Math.random() * bhPositions.length);
        bhPos = bhPositions[idx];
      }

      const vel = new THREE.Vector3(pX, pY, pZ).normalize();
      const speed = typicalStarSpeed * 1.8 + typicalStarSpeed * 0.1 * Math.log(1.1 + 10 * dist / side);
      const velocity = new THREE.Vector3(vel.z * speed, vel.y * speed, -vel.x * speed);
      const position = new THREE.Vector3(pX + bhPos.x, pY + bhPos.y, pZ + bhPos.z);

      bodies.push(new Body(mass, position, velocity));
    }
  }
  return bodies;
}

// ── Procedural textures ─────────────────────────────────────────────

function makeStarTexture(size: number, sharpness: number): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(sharpness, 'rgba(255,255,255,0.6)');
  g.addColorStop(sharpness + 0.2, 'rgba(255,255,255,0.1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function makeCloudTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,0.5)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.2)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// ── Color functions (from app.js) ───────────────────────────────────

// Distance-based coloring: white core → blue/purple edges with soft fade
function colorStarByDistance(dist: number, maxDist: number): [number, number, number] {
  const t = Math.min(1, dist / maxDist); // 0 = center, 1 = edge
  // Core: warm white (1, 0.95, 0.85) → Mid: light blue (0.6, 0.6, 1.0) → Edge: purple (0.4, 0.2, 0.8)
  const r = 1.0 - t * 0.6 + Math.random() * 0.05;
  const g = 0.95 - t * 0.75 + Math.random() * 0.05;
  const b = 0.85 + t * 0.15 + Math.random() * 0.05;
  // Fade brightness at edges for blur effect
  const fade = 1.0 - t * 0.5;
  return [r * fade, g * fade, b * fade];
}

function colorGasCloud(): [number, number, number] {
  const color = new THREE.Color();
  // Blue-purple range (hue 0.65–0.82) for nebula glow
  color.setHSL(0.65 + Math.random() * 0.17, 0.8, 0.4 + 0.4 * Math.random());
  return [color.r, color.g, color.b];
}

// ══════════════════════════════════════════════════════════════════════
// React component
// ══════════════════════════════════════════════════════════════════════

interface SongGalaxyProps {
  songs: Song[];
  onSongClick?: (song: Song) => void;
  onSongHover?: (song: Song | null) => void;
  selectedSongId?: string;
  highlightedEmotion?: string | null;
  showEmotionColors?: boolean;
  onExamine?: (emotion: string, color: string, songs: Song[]) => void;
  onTimeUpdate?: (wallTime: number, physicsActive: boolean) => void;
  gargantua?: boolean;
  /** Ref to a 0→1 scalar. Read per-frame inside useFrame. */
  transitionTRef?: React.MutableRefObject<number>;
  /** Cursor wake on (My Music view, not examining). */
  wakeEnabled?: boolean;
}

const sharedSphereGeo = new THREE.SphereGeometry(20, 16, 16);

const SongGalaxy: React.FC<SongGalaxyProps> = ({
  songs,
  onSongClick,
  onSongHover,
  selectedSongId,
  highlightedEmotion,
  showEmotionColors,
  onTimeUpdate,
  gargantua: _gargantua = false,
  transitionTRef,
  wakeEnabled = false,
}) => {
  void _gargantua; // reserved for future use; transition is driven by transitionTRef
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const starsRef = useRef<THREE.Points>(null);
  const gasRef = useRef<THREE.Points>(null);
  const glowRef = useRef<THREE.Points>(null);
  const hoveredIdx = useRef(-1);
  const { raycaster, pointer, camera, gl, size } = useThree();

  // Cursor wake (My Music): stars and songs get stirred, swept and lit by the
  // moving cursor and spring back. See utils/cursorWake.ts.
  const cursorRef = useRef(createCursorState());
  useEffect(() => trackCursor(gl.domElement, cursorRef.current), [gl]);
  const wakeStrengthRef = useRef(0);     // white stars
  const songWakeStrengthRef = useRef(0); // song dots

  // ── Locked-in config ────────────────────────────────────────────
  const configRef = useRef({
    gScale: 1.0,
    starOpacity: 1.0,
    vfxOpacity: 1.0,
    gasOpacity: 0.18,
    gasSize: 900,
    starSize: 140,
    vfxSize: 80,
    timeScale: 5e8,
    autoRotate: true,
    // Physics freeze window: simulation runs between these wall-clock seconds.
    // Set physicsEnd to freeze the galaxy shape after N seconds of evolution.
    physicsStart: 0,   // seconds — when physics begins (0 = immediately)
    physicsEnd: Infinity, // seconds — Infinity = never freeze
  });

  // ── Textures ────────────────────────────────────────────────────
  const starSmallTex = useMemo(() => makeStarTexture(32, 0.2), []);
  const cloudTex = useMemo(() => makeCloudTexture(), []);

  // ── Initialize N-body system ────────────────────────────────────
  const sim = useMemo(() => {
    const bhPositions: THREE.Vector3[] = [];
    const bodies = createGravitySystem(BODYCOUNT, TYPICAL_STAR_MASS, NUM_BLACKHOLES, bhPositions);
    for (let i = 0; i < NUM_BLACKHOLES; i++) bhPositions.push(bodies[i].position);
    const bodiesVfx = createGravitySystem(BODYCOUNT_VFX, 0.3 * TYPICAL_STAR_MASS, 0, bhPositions);
    const bodiesGas = createGravitySystem(BODYCOUNT_GAS, 0.2 * TYPICAL_STAR_MASS, 0, bhPositions);

    const gravityMain = createGravityApplicator(bodies, bodies, NUM_BLACKHOLES, BODYCOUNT);
    const gravityVfx = createGravityApplicator(bodiesVfx, bodies, NUM_BLACKHOLES, BODYCOUNT);
    const gravityGas = createGravityApplicator(bodiesGas, bodies, NUM_BLACKHOLES, BODYCOUNT);

    // Initial force computation
    gravityMain.updateForces(bodies.length, G * 0.5);
    gravityVfx.updateForces(bodiesVfx.length, G * 0.5);
    gravityGas.updateForces(bodiesGas.length, G * 0.5);

    // Color arrays — computed from initial positions BEFORE pre-sim
    // (so colors match original behavior: white core → blue/purple edges based on spawn position)
    const side = 4300;
    const maxDist = side * 0.6;

    const starColors = new Float32Array(BODYCOUNT * 3);
    for (let i = 0; i < BODYCOUNT; i++) {
      const p = bodies[i].position;
      const dist = Math.sqrt(p.x * p.x + p.z * p.z);
      const [r, g, b] = colorStarByDistance(dist, maxDist);
      starColors[i * 3] = r; starColors[i * 3 + 1] = g; starColors[i * 3 + 2] = b;
    }

    const vfxColors = new Float32Array(BODYCOUNT_VFX * 3);
    for (let i = 0; i < BODYCOUNT_VFX; i++) {
      const p = bodiesVfx[i].position;
      const dist = Math.sqrt(p.x * p.x + p.z * p.z);
      const [r, g, b] = colorStarByDistance(dist, maxDist);
      vfxColors[i * 3] = r; vfxColors[i * 3 + 1] = g; vfxColors[i * 3 + 2] = b;
    }

    const gasColors = new Float32Array(BODYCOUNT_GAS * 3);
    for (let i = 0; i < BODYCOUNT_GAS; i++) {
      const [r, g, b] = colorGasCloud();
      gasColors[i * 3] = r; gasColors[i * 3 + 1] = g; gasColors[i * 3 + 2] = b;
    }


    // Pre-simulate 16 seconds so the galaxy starts already evolved
    const PRE_SIM_SECONDS = 45;
    const PRE_SIM_FPS = 60;
    const preDt = (1 / PRE_SIM_FPS) * 1e9;
    const preG = 1.0 * G; // match gScale
    const preFarPerFrame = Math.max(1, Math.ceil(BODYCOUNT / (120 * 2)));
    for (let frame = 0; frame < PRE_SIM_SECONDS * PRE_SIM_FPS; frame++) {
      verletPositionStep(bodies, preDt);
      verletPositionStep(bodiesVfx, preDt);
      verletPositionStep(bodiesGas, preDt);

      gravityMain.updateForces(preFarPerFrame, preG);
      gravityVfx.updateForces(preFarPerFrame * 20, preG);
      gravityGas.updateForces(preFarPerFrame, preG);

      if (frame % 100 === 0) {
        flattenToDisk(bodies);
        flattenToDisk(bodiesVfx);
        flattenToDisk(bodiesGas);
      }

      verletAccelerationStep(bodies, preDt);
      verletAccelerationStep(bodiesVfx, preDt);
      verletAccelerationStep(bodiesGas, preDt);
    }

    // Keep copies of original colors for desaturation lerping
    const starColorsOrig = new Float32Array(starColors);
    const vfxColorsOrig = new Float32Array(vfxColors);
    const gasColorsOrig = new Float32Array(gasColors);

    return { bodies, bodiesVfx, bodiesGas, gravityMain, gravityVfx, gravityGas, starColors, vfxColors, gasColors, starColorsOrig, vfxColorsOrig, gasColorsOrig };
  }, []);

  // ── Star VFX geometry (per-particle size: small/sharp center, large/soft edges) ──
  const vfxGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(BODYCOUNT_VFX * 3);
    const sizes = new Float32Array(BODYCOUNT_VFX);
    const phases = new Float32Array(BODYCOUNT_VFX);
    const side = 4300;
    const maxDist = side * 0.6;
    for (let i = 0; i < BODYCOUNT_VFX; i++) {
      const p = sim.bodiesVfx[i].position;
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z;
      const dist = Math.sqrt(p.x * p.x + p.z * p.z);
      const t = Math.min(1, dist / maxDist);
      // Center: small (30) = sharp/crisp. Edges: large (160) = soft/blurry
      sizes[i] = 30 + t * 130;
      phases[i] = Math.random() * Math.PI * 2;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(sim.vfxColors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(BODYCOUNT_VFX), 1));
    return geo;
  }, [sim]);

  const vfxMat = useMemo(() => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: starSmallTex },
        uOpacity: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aPhase;
        attribute float aLight;
        uniform float uTime;
        varying vec3 vColor;
        varying float vTwinkle;
        varying float vLight;
        void main() {
          vColor = color;
          vLight = aLight;
          // Slow, uneven twinkle: each star breathes at its own rate.
          float tw = sin(uTime * (0.6 + fract(aPhase * 3.17) * 1.4) + aPhase);
          vTwinkle = 0.55 + 0.45 * tw * tw;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (1.0 + aLight * 0.5) * (300.0 / -mvPos.z);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uOpacity;
        varying vec3 vColor;
        varying float vTwinkle;
        varying float vLight;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          vec3 c = mix(vColor, vec3(1.0), vLight * 0.4);
          float a = tex.a * uOpacity * mix(vTwinkle, 1.0, vLight) * (1.0 + vLight * 1.3);
          gl_FragColor = vec4(c * tex.rgb, a);
        }
      `,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      transparent: true,
      vertexColors: true,
    });
    return mat;
  }, [starSmallTex]);

  // ── Gas geometry ────────────────────────────────────────────────
  const gasGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(BODYCOUNT_GAS * 3);
    for (let i = 0; i < BODYCOUNT_GAS; i++) {
      pos[i * 3] = sim.bodiesGas[i].position.x;
      pos[i * 3 + 1] = sim.bodiesGas[i].position.y;
      pos[i * 3 + 2] = sim.bodiesGas[i].position.z;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(sim.gasColors, 3));
    return geo;
  }, [sim]);

  const gasMat = useMemo(() => new THREE.PointsMaterial({
    size: 1100,
    map: cloudTex,
    blending: THREE.NormalBlending,
    depthTest: false,
    transparent: true,
    opacity: 0.28,
    vertexColors: true,
    sizeAttenuation: true,
  }), [cloudTex]);

  // ── Glow sprites behind song orbs (AdditiveBlending, large soft sprites) ──
  const starLargeTex = useMemo(() => makeStarTexture(64, 0.1), []);

  const glowGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(BODYCOUNT * 3);
    for (let i = 0; i < BODYCOUNT; i++) {
      pos[i * 3] = sim.bodies[i].position.x;
      pos[i * 3 + 1] = sim.bodies[i].position.y;
      pos[i * 3 + 2] = sim.bodies[i].position.z;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(sim.starColors, 3));
    return geo;
  }, [sim]);

  const glowMat = useMemo(() => new THREE.PointsMaterial({
    size: 140,
    map: starLargeTex,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    transparent: true,
    opacity: 0,
    vertexColors: true,
    sizeAttenuation: true,
  }), [starLargeTex]);

  // ── Song orbs in stacked emotion discs ─────────────────────────
  const sortedSongs = useMemo(() =>
    [...songs].sort((a, b) => a.primaryEmotion.localeCompare(b.primaryEmotion)),
  [songs]);

  const instanceScales = useMemo(() =>
    sortedSongs.map(s => getNodeSize(s.energy)),
  [sortedSongs]);

  // Ring assignments for Gargantua mode — maps song.id → { ringIndex, indexInRing, config }.
  const ringAssignments = useMemo(() => assignSongsToRings(sortedSongs), [sortedSongs]);

  // Emotion disc layers — each emotion gets a Y offset, songs orbit within
  const EMOTION_ORDER = ['Frantic', 'Energetic', 'Exuberant', 'Happy', 'Calm', 'Contentment', 'Anxious/Sad', 'Depression'];
  const DISC_SPACING = 120; // Y distance between disc layers (compact)
  const DISC_SPACING_EXPANDED = 600; // Y distance when exploded view
  const DISC_RADIUS_MIN = 300;
  const DISC_RADIUS_MAX = 1800;
  const DRAIN_IN = 110;   // drain mouth: songs fade out here
  const DRAIN_OUT = 1900; // rim where they re-enter

  // Pre-compute per-song orbital parameters (stable across frames)
  const orbitalParams = useMemo(() => {
    return sortedSongs.map((song) => {
      const emotionIdx = EMOTION_ORDER.indexOf(song.primaryEmotion);
      const layerY = (emotionIdx - (EMOTION_ORDER.length - 1) / 2) * DISC_SPACING;
      const angle = Math.random() * Math.PI * 2;
      const radius = DISC_RADIUS_MIN + Math.random() * (DISC_RADIUS_MAX - DISC_RADIUS_MIN);
      const speed = (0.15 + Math.random() * 0.25) * (Math.random() < 0.5 ? 1 : -1); // radians per second, random direction
      const yWobbleAmp = 20 + Math.random() * 40; // vertical wobble amplitude
      const yWobbleFreq = 0.3 + Math.random() * 0.5;
      const yWobblePhase = Math.random() * Math.PI * 2;
      const radiusWobbleAmp = 30 + Math.random() * 60;
      const radiusWobbleFreq = 0.2 + Math.random() * 0.3;
      const radiusWobblePhase = Math.random() * Math.PI * 2;
      return { layerY, angle, radius, speed, yWobbleAmp, yWobbleFreq, yWobblePhase, radiusWobbleAmp, radiusWobbleFreq, radiusWobblePhase };
    });
  }, [sortedSongs]);

  // Per-song clock: songs near the cursor run slow so they're easy to click.
  const songClock = useMemo(() => new Float32Array(orbitalParams.length), [orbitalParams]);
  const songSlow = useMemo(() => new Float32Array(orbitalParams.length).fill(1), [orbitalParams]);
  const controls = useThree((s) => s.controls) as unknown as { autoRotateSpeed?: number } | null;
  const slowRef = useRef(1);
  const songCursorD = useMemo(() => new Float32Array(orbitalParams.length), [orbitalParams]);
  const songCaught = useMemo(() => new Uint8Array(orbitalParams.length), [orbitalParams]);
  const lastCursor = useRef({ x: -1, y: -1 });
  // Spatial: songs stretch along their orbit as they swing in close to the black hole.
  const spStretch = useMemo(() => new Float32Array(orbitalParams.length).fill(1), [orbitalParams]);
  const spDir = useMemo(() => new Float32Array(orbitalParams.length * 3), [orbitalParams]);
  const spClose = useMemo(() => new Float32Array(orbitalParams.length), [orbitalParams]);
  const spHead = useMemo(() => new Float32Array(orbitalParams.length * 3), [orbitalParams]);
  const songVis = useMemo(() => new Float32Array(orbitalParams.length).fill(1), [orbitalParams]);
  const spLiquid = useMemo(() => new Float32Array(orbitalParams.length), [orbitalParams]);
  const inkGeo = useMemo(() => {
    const n = orbitalParams.length * LIQUID_PER_SONG;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aWeight', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [orbitalParams]);
  const inkMat = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: inkVert,
    fragmentShader: inkFrag,
    uniforms: { uFocal: { value: 500 } },
    vertexColors: true,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  }), []);
  const inkScene = useMemo(() => {
    const sc = new THREE.Scene();
    const pts = new THREE.Points(inkGeo, inkMat);
    pts.frustumCulled = false;
    pts.matrixAutoUpdate = false; // follows the song mesh's world transform
    sc.add(pts);
    return sc;
  }, [inkGeo, inkMat]);
  const inkTarget = useMemo(() => new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
  }), []);
  useEffect(() => () => { inkTarget.dispose(); inkGeo.dispose(); inkMat.dispose(); }, [inkTarget, inkGeo, inkMat]);
  const liquidMat = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: liquidVert,
    fragmentShader: liquidFrag,
    uniforms: { uInk: { value: inkTarget.texture }, uTexel: { value: new THREE.Vector2(1, 1) } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
  }), [inkTarget]);
  const liquidRef = useRef<THREE.Mesh>(null);
  const boundsTick = useRef(0);
  // Paint-swirl deformation near the drain center: stretch amount and direction per song.
  const songStretch = useMemo(() => new Float32Array(orbitalParams.length).fill(1), [orbitalParams]);
  const songStretchDir = useMemo(() => new Float32Array(orbitalParams.length * 3), [orbitalParams]);
  const hoverRingRef = useRef<THREE.Mesh>(null);
  const _proj = useMemo(() => new THREE.Vector3(), []);

  // Drain swirl state (Colors On): each song's current radius and angle.
  const drainR = useMemo(() => Float32Array.from(orbitalParams, (p) => p.radius), [orbitalParams]);
  const drainA = useMemo(() => Float32Array.from(orbitalParams, (p) => p.angle), [orbitalParams]);

  // Wake buffers.
  const starWake = useMemo(() => new CursorWake(BODYCOUNT_VFX), []);
  const vfxRest = useMemo(() => {
    const a = new Float32Array(BODYCOUNT_VFX * 3);
    for (let i = 0; i < BODYCOUNT_VFX; i++) {
      const p = sim.bodiesVfx[i].position;
      a[i * 3] = p.x; a[i * 3 + 1] = p.y; a[i * 3 + 2] = p.z;
    }
    return a;
  }, [sim]);
  const vfxOffset = useMemo(() => new Float32Array(BODYCOUNT_VFX * 3), []);
  const starsDisplaced = useRef(false);
  const songWake = useMemo(() => new CursorWake(sortedSongs.length), [sortedSongs]);
  const songRest = useMemo(() => new Float32Array(sortedSongs.length * 3), [sortedSongs]);
  const songOffset = useMemo(() => new Float32Array(sortedSongs.length * 3), [sortedSongs]);
  const songScale = useMemo(() => new Float32Array(sortedSongs.length), [sortedSongs]);

  // Init instanced mesh colors
  const initialized = useRef(false);
  useEffect(() => {
    if (!meshRef.current) return;
    const dummy = new THREE.Matrix4();
    const colors = new Float32Array(sortedSongs.length * 3);
    const color = new THREE.Color();

    for (let i = 0; i < sortedSongs.length; i++) {
      const p = orbitalParams[i];
      const x = Math.cos(p.angle) * p.radius;
      const z = Math.sin(p.angle) * p.radius;
      const s = instanceScales[i];
      dummy.makeTranslation(x, p.layerY, z);
      dummy.scale(new THREE.Vector3(s, s, s));
      meshRef.current.setMatrixAt(i, dummy);
      color.set(emotionColors[sortedSongs[i].primaryEmotion] || '#ffffff');
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    meshRef.current.instanceMatrix.needsUpdate = true;
    meshRef.current.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    initialized.current = true;
  }, [sortedSongs, orbitalParams, instanceScales]);
  const elapsedRef = useRef(0);
  const expansionRef = useRef(0); // 0 = compact, 1 = exploded
  const highlightScaleRef = useRef(0); // 0 = no highlight scale, 1 = full highlight scale
  const desatRef = useRef(0); // 0 = full color, 1 = neutral grey
  const wallClockRef = useRef(45); // starts at 45 to match pre-simulation

  // ── Physics + render loop ───────────────────────────────────────
  const accFarDt = useRef(0);
  const updateCounter = useRef(0);

  useFrame((_state, delta) => {
    const cfg = configRef.current;
    const dt = Math.min(1 / 60, delta) * cfg.timeScale;
    const gConst = cfg.gScale * G;

    // Gargantua transition scalar (0 = full galaxy, 1 = full Gargantua rings).
    const tT = transitionTRef?.current ?? 0;
    const galaxyWeight = 1 - tT;

    // Track wall-clock time for physics freeze window
    wallClockRef.current += Math.min(1 / 60, delta);
    const wallTime = wallClockRef.current;
    const physicsActive = wallTime >= cfg.physicsStart && wallTime < cfg.physicsEnd && tT < 0.85;

    // Report time to parent for debug timer overlay
    onTimeUpdate?.(wallTime, physicsActive);

    // Smooth lerp between compact (0) and exploded (1) — computed early for particle desaturation
    const targetExpansion = showEmotionColors ? 1 : 0;
    expansionRef.current += (targetExpansion - expansionRef.current) * 0.04;
    const exp = expansionRef.current;

    // Smooth lerp for highlight scale (when emotion is clicked)
    const targetHighlightScale = (highlightedEmotion && exp < 0.1) ? 1 : 0;
    highlightScaleRef.current += (targetHighlightScale - highlightScaleRef.current) * 0.08;
    const hlScale = highlightScaleRef.current;

    // Desaturation factor: galaxy particles always neutral so emotion orb colors pop
    const targetDesat = 1;
    desatRef.current += (targetDesat - desatRef.current) * 0.06;
    const desat = desatRef.current;

    const farPerFrame = Math.max(1, Math.ceil(BODYCOUNT / (120 * 2)));

    // Only run physics within the freeze window
    if (physicsActive) {
      // Verlet position step
      verletPositionStep(sim.bodies, dt);
      verletPositionStep(sim.bodiesVfx, dt);
      verletPositionStep(sim.bodiesGas, dt);

      // Gravity (subset per frame)
      accFarDt.current += dt;
      if (accFarDt.current >= cfg.timeScale / 60) {
        sim.gravityMain.updateForces(farPerFrame, gConst);
        sim.gravityVfx.updateForces(farPerFrame * 20, gConst);
        sim.gravityGas.updateForces(farPerFrame, gConst);
        accFarDt.current -= cfg.timeScale / 60;
        updateCounter.current = (updateCounter.current + 1) % 100;
      }

      // Flatten to disk periodically
      if (updateCounter.current === 0) {
        flattenToDisk(sim.bodies);
        flattenToDisk(sim.bodiesVfx);
        flattenToDisk(sim.bodiesGas);
      }

      // Verlet acceleration step
      verletAccelerationStep(sim.bodies, dt);
      verletAccelerationStep(sim.bodiesVfx, dt);
      verletAccelerationStep(sim.bodiesGas, dt);
    }

    // Update VFX star positions (skip when physics frozen — positions unchanged)
    // Wake strength eases in/out with the view so it never pops.
    // Off in Spatial and when emotion colors are on: those views stay still under the cursor.
    // My Music: the white stars always move and light up around the cursor.
    // Song dots only do with nothing selected and Colors Off; with Colors On or
    // an emotion selected they stay put (selected ones stop under the cursor).
    wakeStrengthRef.current += ((wakeEnabled ? 1 - tT : 0) - wakeStrengthRef.current) * 0.08;
    songWakeStrengthRef.current += ((wakeEnabled && !highlightedEmotion && !showEmotionColors ? 1 - tT : 0) - songWakeStrengthRef.current) * 0.08;
    const wakeK = wakeStrengthRef.current;
    const songWakeK = songWakeStrengthRef.current;
    const cursor = cursorRef.current;

    if (starsRef.current) {
      if (physicsActive) {
        for (let i = 0; i < BODYCOUNT_VFX; i++) {
          const b = sim.bodiesVfx[i].position;
          vfxRest[i * 3] = b.x; vfxRest[i * 3 + 1] = b.y; vfxRest[i * 3 + 2] = b.z;
        }
      }
      const pos = starsRef.current.geometry.attributes.position as THREE.BufferAttribute;
      const lightAttr = starsRef.current.geometry.attributes.aLight as THREE.BufferAttribute;
      const moved = starWake.step(vfxRest, BODYCOUNT_VFX, vfxOffset, camera as THREE.PerspectiveCamera, size.width, size.height, cursor, delta, wakeK);
      if (physicsActive || moved || starsDisplaced.current) {
        const arr = pos.array as Float32Array;
        for (let i = 0; i < BODYCOUNT_VFX * 3; i++) arr[i] = vfxRest[i] + vfxOffset[i];
        pos.needsUpdate = true;
      }
      starsDisplaced.current = moved;
      (lightAttr.array as Float32Array).set(starWake.light);
      lightAttr.needsUpdate = true;
      (starsRef.current.material as THREE.ShaderMaterial).uniforms.uOpacity.value = cfg.vfxOpacity * galaxyWeight;
      (starsRef.current.material as THREE.ShaderMaterial).uniforms.uTime.value += delta;
    }

    // Update glow sprite positions (behind song orbs)
    if (glowRef.current) {
      if (physicsActive) {
        const pos = glowRef.current.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < BODYCOUNT; i++) {
          pos.setXYZ(i, sim.bodies[i].position.x, sim.bodies[i].position.y, sim.bodies[i].position.z);
        }
        pos.needsUpdate = true;
      }
      (glowRef.current.material as THREE.PointsMaterial).opacity = cfg.starOpacity * galaxyWeight;

      // Desaturate glow when emotion colors are showing
      const glowCol = glowRef.current.geometry.attributes.color as THREE.BufferAttribute;
      if (glowCol) {
        for (let i = 0; i < BODYCOUNT; i++) {
          const or = sim.starColorsOrig[i * 3], og = sim.starColorsOrig[i * 3 + 1], ob = sim.starColorsOrig[i * 3 + 2];
          const lum = or * 0.299 + og * 0.587 + ob * 0.114;
          glowCol.setXYZ(i, or + (lum - or) * desat, og + (lum - og) * desat, ob + (lum - ob) * desat);
        }
        glowCol.needsUpdate = true;
      }
    }

    // Update gas positions (skip when physics frozen)
    if (gasRef.current) {
      if (physicsActive) {
        const pos = gasRef.current.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < BODYCOUNT_GAS; i++) {
          pos.setXYZ(i, sim.bodiesGas[i].position.x, sim.bodiesGas[i].position.y, sim.bodiesGas[i].position.z);
        }
        pos.needsUpdate = true;
      }
      (gasRef.current.material as THREE.PointsMaterial).opacity = cfg.gasOpacity * galaxyWeight;
      (gasRef.current.material as THREE.PointsMaterial).size = cfg.gasSize;

      // Desaturate gas clouds when emotion colors are showing
      const gasCol = gasRef.current.geometry.attributes.color as THREE.BufferAttribute;
      if (gasCol) {
        for (let i = 0; i < BODYCOUNT_GAS; i++) {
          const or = sim.gasColorsOrig[i * 3], og = sim.gasColorsOrig[i * 3 + 1], ob = sim.gasColorsOrig[i * 3 + 2];
          const lum = or * 0.299 + og * 0.587 + ob * 0.114;
          gasCol.setXYZ(i, or + (lum - or) * desat, og + (lum - og) * desat, ob + (lum - ob) * desat);
        }
        gasCol.needsUpdate = true;
      }
    }

    // Desaturate VFX stars when emotion colors are showing
    if (starsRef.current) {
      const vfxCol = starsRef.current.geometry.attributes.color as THREE.BufferAttribute;
      if (vfxCol) {
        for (let i = 0; i < BODYCOUNT_VFX; i++) {
          const or = sim.vfxColorsOrig[i * 3], og = sim.vfxColorsOrig[i * 3 + 1], ob = sim.vfxColorsOrig[i * 3 + 2];
          const lum = or * 0.299 + og * 0.587 + ob * 0.114;
          vfxCol.setXYZ(i, or + (lum - or) * desat, og + (lum - og) * desat, ob + (lum - ob) * desat);
        }
        vfxCol.needsUpdate = true;
      }
    }

    // Update song orb positions — stacked emotion discs with orbital motion
    elapsedRef.current += delta;

    // Interpolated disc spacing
    const currentSpacing = DISC_SPACING + (DISC_SPACING_EXPANDED - DISC_SPACING) * exp;
    // Orb scale multiplier: small when blended, large when showing colors
    const orbScaleMult = 1 + exp * 3; // 1x → 4x

    const dtc = Math.min(delta, 1 / 30);
    if (meshRef.current && initialized.current && meshRef.current.instanceColor) {
      const dummy = new THREE.Matrix4();
      const color = new THREE.Color();
      let needsColorUpdate = false;

      for (let i = 0; i < sortedSongs.length; i++) {
        const song = sortedSongs[i];
        const p = orbitalParams[i];
        const isSelected = song.id === selectedSongId;
        const isDimmed = highlightedEmotion ? song.primaryEmotion !== highlightedEmotion : false;
        const isHovered = i === hoveredIdx.current;

        // Recalculate layerY with current spacing
        const emotionIdx = EMOTION_ORDER.indexOf(song.primaryEmotion);
        const layerY = (emotionIdx - (EMOTION_ORDER.length - 1) / 2) * currentSpacing;

        // Orbital position, on this song's own (slowable) clock
        songClock[i] += delta * songSlow[i];
        const st = songClock[i];
        const currentAngle = p.angle + p.speed * st;
        const currentRadius = p.radius + Math.sin(st * p.radiusWobbleFreq + p.radiusWobblePhase) * p.radiusWobbleAmp;
        let x = Math.cos(currentAngle) * currentRadius;
        let z = Math.sin(currentAngle) * currentRadius;
        let y = layerY + Math.sin(st * p.yWobbleFreq + p.yWobblePhase) * p.yWobbleAmp;

        // Drain swirl (Colors On): songs spiral slowly inward, speeding up near
        // the center, while the layers funnel down into it like paint down a
        // drain. Songs that reach the middle fade out and re-enter at the rim.
        let drainScale = 1;
        {
          let r = drainR[i];
          const dts = dtc * songSlow[i];
          r -= (12 + 6000 / r) * dts;
          let a = drainA[i] + Math.min(1.4, 0.08 * Math.pow(900 / r, 1.3)) * dts;
          if (r < DRAIN_IN) {
            r = DRAIN_OUT - ((i * 0.618034) % 1) * 120;
            a += 1.7;
          }
          drainR[i] = r; drainA[i] = a;
          if (exp > 0.001) {
            const funnel = Math.pow(Math.min(1, Math.max(0, (r - DRAIN_IN) / (DRAIN_OUT - DRAIN_IN))), 0.7);
            const dip = (1 - funnel) * (1 - funnel) * 420;
            const wob = Math.sin(st * p.yWobbleFreq + p.yWobblePhase) * p.yWobbleAmp * funnel;
            const dx = Math.cos(a) * r, dz = Math.sin(a) * r;
            const dy = layerY * funnel + wob - dip;
            x += (dx - x) * exp; y += (dy - y) * exp; z += (dz - z) * exp;
            // Shrink toward the center and fade in/out at the ends of the path.
            const fadeIn = THREE.MathUtils.smoothstep(r, DRAIN_IN, DRAIN_IN + 220);
            const fadeOut = 1 - THREE.MathUtils.smoothstep(r, DRAIN_OUT - 160, DRAIN_OUT);
            drainScale = 1 + ((0.35 + 0.65 * funnel) * fadeIn * fadeOut - 1) * exp;
            // Smear along the swirl as songs near the center, like paint being
            // pulled down a drain: long and thin, with a little wobble so they
            // don't all look identical.
            // Mostly round on the outside; the smear builds up close to the center.
            const pull = Math.pow(1 - funnel, 3.5);
            const wobble = 1 + 0.35 * Math.sin(st * 0.9 + i * 1.7);
            songStretch[i] = 1 + pull * 6 * wobble * exp;
            // Direction: along the swirl, tipping inward and down as it nears the drain.
            _stretchDir.set(-Math.sin(a) - Math.cos(a) * 0.35 * pull, -0.9 * pull, Math.cos(a) - Math.sin(a) * 0.35 * pull).normalize();
            songStretchDir[i * 3] = _stretchDir.x; songStretchDir[i * 3 + 1] = _stretchDir.y; songStretchDir[i * 3 + 2] = _stretchDir.z;
          } else {
            songStretch[i] = 1;
          }
        }

        if (isSelected) color.set('#ffffff');
        else if (exp > 0.1) {
          // Showing emotion colors (lerp in as expansion grows)
          color.set(emotionColors[song.primaryEmotion] || '#ffffff');
          if (isDimmed) color.multiplyScalar(0.15);
          else if (isHovered) color.lerp(new THREE.Color('#ffffff'), 0.3);
        } else if (highlightedEmotion) {
          // Emotion highlighted — show its color, dim others
          if (isDimmed) {
            color.set('#1a1a2a');
          } else {
            color.set(emotionColors[song.primaryEmotion] || '#ffffff');
            if (isHovered) color.lerp(new THREE.Color('#ffffff'), 0.3);
          }
        } else {
          // Default state — show emotion colors
          color.set(emotionColors[song.primaryEmotion] || '#ffffff');
          if (isHovered) color.lerp(new THREE.Color('#ffffff'), 0.3);
        }

        const ic = meshRef.current.instanceColor!;
        const cr = ic.getX(i), cg = ic.getY(i), cb = ic.getZ(i);
        const lr = cr + (color.r - cr) * 0.12;
        const lg = cg + (color.g - cg) * 0.12;
        const lb = cb + (color.b - cb) * 0.12;
        if (Math.abs(lr - cr) > 0.001 || Math.abs(lg - cg) > 0.001 || Math.abs(lb - cb) > 0.001) {
          ic.setXYZ(i, lr, lg, lb);
          needsColorUpdate = true;
        }

        let s = instanceScales[i] * orbScaleMult * drainScale;
        // Scale up highlighted emotion orbs even when colors are off (smooth lerp)
        if (!isDimmed) s *= 1 + hlScale * 2; // 1x → 3x
        if (isSelected) s *= 1.8;
        else if (isHovered) s *= 1.3;
        else if (isDimmed) s *= 0.6;

        // Blend galaxy orbital position with emotion-ring position by transitionT
        // using a quadratic bezier whose midpoint biases toward Gargantua's center.
        // Songs on inner rings (ringIndex 0) finish first for a staggered arrival.
        _galaxyPos.set(x, y, z);
        const assignment = ringAssignments.get(song.id);
        if (assignment && tT > 0.0001) {
          computeRingOrbitPosition(assignment, st, _ringPos);
          // Orbit direction (a moment ahead) and how close in the song is.
          computeRingOrbitPosition(assignment, st + 0.25, _ringPos2);
          _ringPos2.sub(_ringPos).normalize();
          spDir[i * 3] = _ringPos2.x; spDir[i * 3 + 1] = _ringPos2.y; spDir[i * 3 + 2] = _ringPos2.z;
          const close = THREE.MathUtils.smoothstep(_ringPos.length(), 2100, 600);
          spClose[i] = close;
          // Inner rings melt; outer rings stay dots.
          spLiquid[i] = THREE.MathUtils.smoothstep(_ringPos.length(), 1000, 650);
          spHead[i * 3] = _ringPos.x; spHead[i * 3 + 1] = _ringPos.y; spHead[i * 3 + 2] = _ringPos.z;
          spStretch[i] = 1;

          const staggerLead = 0.18;
          const staggerPerRing = staggerLead / 7; // 8 rings, spread across [0, 0.18]
          const localT = Math.max(0, Math.min(1, (tT - assignment.ringIndex * staggerPerRing) / (1 - staggerLead)));
          const eased = localT * localT * (3 - 2 * localT);

          // Midpoint biased 40% toward Gargantua center (world origin).
          _bezierMid.copy(_galaxyPos).multiplyScalar(0.4);
          _bezierA.copy(_galaxyPos).lerp(_bezierMid, eased);
          _bezierB.copy(_bezierMid).lerp(_ringPos, eased);
          _finalPos.copy(_bezierA).lerp(_bezierB, eased);
        } else {
          _finalPos.copy(_galaxyPos);
          spLiquid[i] = 0;
        }

        // In Spatial, songs passing behind the black hole fade into its shadow
        // instead of drawing on top of it. Shadow radius matches CRIT_B in the
        // Gargantua shader (2.598 * 80).
        songVis[i] = 1;
        if (tT > 0.01) {
          _occToSong.subVectors(_finalPos, camera.position);
          const songDist = _occToSong.length();
          _occToSong.divideScalar(songDist);
          _occToBH.copy(camera.position).negate();
          const along = _occToBH.dot(_occToSong);
          if (along > 0 && songDist > along) {
            const perp = Math.sqrt(Math.max(0, _occToBH.lengthSq() - along * along));
            const hidden = 1 - THREE.MathUtils.smoothstep(perp, 160, 330);
            s *= 1 - hidden * tT;
            songVis[i] = 1 - hidden;
          }
        }

        songRest[i * 3] = _finalPos.x; songRest[i * 3 + 1] = _finalPos.y; songRest[i * 3 + 2] = _finalPos.z;
        songScale[i] = s;
      }

      // Stopping under the cursor so songs can be caught and clicked:
      //  - My Music, nothing selected: nothing stops (free motion + wake).
      //  - My Music, emotion selected: that emotion's dots near the cursor stop.
      //  - Spatial: dots near the cursor stop; the rest keep orbiting.
      // Only dots within a small field of the cursor stop, never everything.
      {
        const cam = camera as THREE.PerspectiveCamera;
        const spatial = tT > 0.5;
        const stopping = spatial || !!highlightedEmotion;
        songCursorD.fill(Infinity);
        let minD = Infinity;
        if (cursor.active && stopping) {
          const focalPx = size.height / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
          for (let i = 0; i < sortedSongs.length; i++) {
            if (songScale[i] < 0.01) continue;
            if (!spatial && sortedSongs[i].primaryEmotion !== highlightedEmotion) continue;
            _proj.set(songRest[i * 3], songRest[i * 3 + 1], songRest[i * 3 + 2]);
            const dist = cam.position.distanceTo(_proj);
            _proj.project(cam);
            if (_proj.z >= 1) continue;
            const sx = (_proj.x * 0.5 + 0.5) * size.width, sy = (-_proj.y * 0.5 + 0.5) * size.height;
            // Measure to the dot's edge, so big (zoomed-in) dots count too.
            const rPx = (20 * songScale[i] * focalPx) / Math.max(1, dist);
            const d = Math.hypot(sx - cursor.x, sy - cursor.y) - rPx;
            songCursorD[i] = d;
            if (d < minD) minD = d;
          }
        }
        // Dots inside the field when the cursor moves get "caught" and freeze.
        // While the cursor rests, dots drifting in pass through instead of
        // stopping, so the area never clogs up. Caught dots are let go once the
        // cursor is well away from them.
        const moved = Math.hypot(cursor.x - lastCursor.current.x, cursor.y - lastCursor.current.y) > 0.5;
        lastCursor.current.x = cursor.x; lastCursor.current.y = cursor.y;
        const kl = 1 - Math.exp(-10 * delta);
        for (let i = 0; i < sortedSongs.length; i++) {
          const d = songCursorD[i];
          songCaught[i] = moved ? (d < 55 ? 1 : 0) : (songCaught[i] && d < 90 ? 1 : 0);
          songSlow[i] += ((songCaught[i] ? 0 : 1) - songSlow[i]) * kl;
        }
        // The galaxy's slow auto-turn would carry a caught dot away, so it
        // pauses while a selected dot is right under the cursor.
        const spinTarget = THREE.MathUtils.smoothstep(minD, 6, 40);
        slowRef.current += (spinTarget - slowRef.current) * (1 - Math.exp(-(spinTarget < slowRef.current ? 8 : 2.5) * delta));
        if (controls && controls.autoRotateSpeed !== undefined) controls.autoRotateSpeed = 0.18 * slowRef.current;
      }

      // Second pass: add the cursor wake, light up stirred songs.
      songWake.step(songRest, sortedSongs.length, songOffset, camera as THREE.PerspectiveCamera, size.width, size.height, cursor, delta, songWakeK);
      const ic = meshRef.current.instanceColor!;
      for (let i = 0; i < sortedSongs.length; i++) {
        const light = songWake.light[i];
        // In Spatial the inner songs are drawn as liquid, so their dot shrinks
        // away; a song caught under the cursor condenses back into a dot.
        const melt = spLiquid[i] * songSlow[i] * THREE.MathUtils.smoothstep(tT, 0.6, 1);
        const s = songScale[i] * (1 + light * 0.5) * (1 - 0.6 * melt);
        // My Music's drain smear fades out as Spatial's orbital stretch fades in.
        const useSp = tT > 0.5;
        const sx = useSp ? 1 + (spStretch[i] - 1) * tT : 1 + (songStretch[i] - 1) * (1 - tT);
        const dirArr = useSp ? spDir : songStretchDir;
        _finalPos.set(songRest[i * 3] + songOffset[i * 3], songRest[i * 3 + 1] + songOffset[i * 3 + 1], songRest[i * 3 + 2] + songOffset[i * 3 + 2]);
        if (sx > 1.01) {
          _stretchQ.setFromUnitVectors(_xAxis, _stretchDir.set(dirArr[i * 3], dirArr[i * 3 + 1], dirArr[i * 3 + 2]));
          const thin = s / Math.sqrt(sx);
          dummy.compose(_finalPos, _stretchQ, _scaleVec.set(s * sx, thin, thin));
        } else {
          dummy.makeTranslation(_finalPos.x, _finalPos.y, _finalPos.z);
          dummy.scale(_scaleVec.set(s, s, s));
        }
        meshRef.current.setMatrixAt(i, dummy);
        if (light > 0.01) {
          const k = light * 0.05;
          ic.setXYZ(i, ic.getX(i) + (1 - ic.getX(i)) * k, ic.getY(i) + (1 - ic.getY(i)) * k, ic.getZ(i) + (1 - ic.getZ(i)) * k);
          needsColorUpdate = true;
        }
      }

      // Outline ring around the hovered song, like in Global.
      const ring = hoverRingRef.current;
      if (ring) {
        const h = hoveredIdx.current;
        const ringAllowed = tT > 0.5 || (!!highlightedEmotion && h >= 0 && sortedSongs[h]?.primaryEmotion === highlightedEmotion);
        if (ringAllowed && h >= 0 && h < sortedSongs.length && songScale[h] > 0.01 && cursor.active) {
          ring.visible = true;
          ring.position.set(songRest[h * 3] + songOffset[h * 3], songRest[h * 3 + 1] + songOffset[h * 3 + 1], songRest[h * 3 + 2] + songOffset[h * 3 + 2]);
          // Ring sits just outside the dot, but never smaller than ~11px on screen.
          const cam = camera as THREE.PerspectiveCamera;
          const pxToWorld = cam.position.distanceTo(ring.position) / (size.height / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))));
          const rs = Math.max(20 * songScale[h] * (1 + songWake.light[h] * 0.5) * 1.6, 11 * pxToWorld);
          ring.scale.setScalar(rs);
          // Hide once the cursor has moved clear of the dot (moving into empty
          // space doesn't send a hover-off for an instanced mesh).
          _proj.copy(ring.position).project(cam);
          const rx = (_proj.x * 0.5 + 0.5) * size.width, ry = (-_proj.y * 0.5 + 0.5) * size.height;
          if (Math.hypot(rx - cursor.x, ry - cursor.y) > rs / pxToWorld + 6) ring.visible = false;
          // Zoomed out, dots are too small to tell apart: no ring until you get closer.
          if ((20 * songScale[h]) / pxToWorld < 4.5) ring.visible = false;
          ring.quaternion.copy(_ringQ.copy(camera.quaternion));
          (ring.material as THREE.MeshBasicMaterial).color.setRGB(ic.getX(h), ic.getY(h), ic.getZ(h));
        } else ring.visible = false;
      }

      // Songs move far from where they started (Spatial rings, the drain), so the
      // cached bounds go stale and hover hit-tests miss. Refresh them now and then.
      if ((boundsTick.current = (boundsTick.current + 1) % 15) === 0) {
        meshRef.current.computeBoundingSphere();
        meshRef.current.boundingSphere!.radius *= 1.1;
      }

      // Spatial liquid (see LIQUID_PER_SONG). Off in My Music.
      const liquidFade = THREE.MathUtils.smoothstep(tT, 0.6, 1);
      const liquid = liquidRef.current;
      if (liquid) {
        liquid.visible = liquidFade > 0.001;
        if (liquid.visible) {
          const cam = camera as THREE.PerspectiveCamera;
          // Ink buffer at half resolution: softer and cheaper.
          const dpr = gl.getPixelRatio();
          const iw = Math.max(4, Math.floor(size.width * dpr * 0.5)), ih = Math.max(4, Math.floor(size.height * dpr * 0.5));
          if (inkTarget.width !== iw || inkTarget.height !== ih) inkTarget.setSize(iw, ih);
          (liquidMat.uniforms.uTexel.value as THREE.Vector2).set(1 / iw, 1 / ih);
          inkMat.uniforms.uFocal.value = (ih / 2) / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
          const ip = inkGeo.attributes.position.array as Float32Array;
          const icol = inkGeo.attributes.color.array as Float32Array;
          const isz = inkGeo.attributes.aSize.array as Float32Array;
          const iwt = inkGeo.attributes.aWeight.array as Float32Array;
          for (let i = 0; i < sortedSongs.length; i++) {
            const base = i * LIQUID_PER_SONG;
            const assignment = ringAssignments.get(sortedSongs[i].id);
            const wgt = spLiquid[i] * songSlow[i] * songVis[i] * liquidFade;
            if (!assignment || wgt < 0.01) {
              for (let j = 0; j < LIQUID_PER_SONG; j++) iwt[base + j] = 0;
              continue;
            }
            const r = ic.getX(i), g = ic.getY(i), b = ic.getZ(i);
            // Blob grows toward the hole so neighbors overlap and fuse.
            const radius = 20 * Math.max(songScale[i], 0.5) * (1.0 + 1.6 * spLiquid[i]);
            // Second blob trails behind along the orbit, so the fused shapes
            // smear into swirling ribbons rather than round puddles.
            const ax = assignment.config.axis;
            const back = -(0.03 + 0.1 * spLiquid[i]) * Math.sign(assignment.config.angularSpeed || 1);
            const c = Math.cos(back), sn = Math.sin(back);
            let px = spHead[i * 3], py = spHead[i * 3 + 1], pz = spHead[i * 3 + 2];
            for (let j = 0; j < LIQUID_PER_SONG; j++) {
              const k = base + j;
              ip[k * 3] = px; ip[k * 3 + 1] = py; ip[k * 3 + 2] = pz;
              icol[k * 3] = r; icol[k * 3 + 1] = g; icol[k * 3 + 2] = b;
              isz[k] = radius * 2 * (j === 0 ? 1 : 0.85);
              iwt[k] = wgt * (j === 0 ? 1 : 0.8);
              const dot = ax.x * px + ax.y * py + ax.z * pz;
              const cx = ax.y * pz - ax.z * py, cy = ax.z * px - ax.x * pz, cz = ax.x * py - ax.y * px;
              const nx = px * c + cx * sn + ax.x * dot * (1 - c);
              const ny = py * c + cy * sn + ax.y * dot * (1 - c);
              const nz = pz * c + cz * sn + ax.z * dot * (1 - c);
              px = nx; py = ny; pz = nz;
            }
          }
          inkGeo.attributes.position.needsUpdate = true;
          inkGeo.attributes.color.needsUpdate = true;
          inkGeo.attributes.aSize.needsUpdate = true;
          inkGeo.attributes.aWeight.needsUpdate = true;
          // Splat the ink offscreen; the full-screen liquid mesh reads it.
          const inkPts = inkScene.children[0];
          inkPts.matrix.copy(meshRef.current.matrixWorld);
          inkPts.matrixWorld.copy(meshRef.current.matrixWorld);
          const prev = gl.getRenderTarget();
          const prevClear = gl.getClearAlpha();
          gl.getClearColor(_prevClearColor);
          gl.setRenderTarget(inkTarget);
          gl.setClearColor(0x000000, 0);
          gl.clear(true, false, false);
          gl.render(inkScene, cam);
          gl.setRenderTarget(prev);
          gl.setClearColor(_prevClearColor, prevClear);
        }
      }

      meshRef.current.instanceMatrix.needsUpdate = true;
      if (needsColorUpdate) meshRef.current.instanceColor!.needsUpdate = true;
    }
    endCursorFrame(cursor, delta);
  });

  // ── Pointer interaction ─────────────────────────────────────────
  const handlePointerMove = useCallback(() => {
    if (!meshRef.current) return;
    raycaster.setFromCamera(pointer, camera);
    const intersects = raycaster.intersectObject(meshRef.current);
    if (intersects.length > 0 && intersects[0].instanceId !== undefined) {
      const idx = intersects[0].instanceId;
      if (idx !== hoveredIdx.current) {
        hoveredIdx.current = idx;
        onSongHover?.(sortedSongs[idx]);
      }
    } else if (hoveredIdx.current !== -1) {
      hoveredIdx.current = -1;
      onSongHover?.(null);
    }
  }, [sortedSongs, onSongHover, raycaster, pointer, camera]);

  const handleClick = useCallback((e: ThreeEvent<MouseEvent>) => {
    if (!meshRef.current || e.instanceId === undefined) return;
    onSongClick?.(sortedSongs[e.instanceId]);
  }, [sortedSongs, onSongClick]);

  return (
    <group>
      <points ref={gasRef} geometry={gasGeo} material={gasMat} />
      <points ref={glowRef} geometry={glowGeo} material={glowMat} />
      <points ref={starsRef} geometry={vfxGeo} material={vfxMat} />
      <instancedMesh
        ref={meshRef}
        args={[sharedSphereGeo, undefined, sortedSongs.length]}
        onPointerMove={handlePointerMove}
        onClick={handleClick}
      >
        <meshBasicMaterial
          transparent
          opacity={showEmotionColors ? 1.0 : 0.7}
          toneMapped={false}
        />
      </instancedMesh>
      {/* Spatial liquid: full-screen pass that draws the fused ink */}
      <mesh ref={liquidRef} material={liquidMat} frustumCulled={false} visible={false} renderOrder={5} raycast={() => null}>
        <planeGeometry args={[2, 2]} />
      </mesh>
      {/* Outline ring around the hovered song (positioned each frame) */}
      <mesh ref={hoverRingRef} visible={false} renderOrder={10}>
        <ringGeometry args={[0.84, 1, 48]} />
        <meshBasicMaterial transparent opacity={0.85} side={THREE.DoubleSide} depthWrite={false} depthTest={false} toneMapped={false} />
      </mesh>
    </group>
  );
};


export default SongGalaxy;
