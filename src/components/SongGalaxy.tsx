import React, { useRef, useMemo, useCallback, useEffect } from 'react';
import { useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { Song, emotionColors, getNodeSize } from '@/data/mockSongs';
import { assignSongsToRings, computeRingOrbitPosition } from '@/utils/emotionRings';

// Scratch vectors for ring-blend math (hoisted to avoid per-frame allocation).
const _galaxyPos = new THREE.Vector3();
const _ringPos = new THREE.Vector3();
const _finalPos = new THREE.Vector3();
const _bezierMid = new THREE.Vector3();
const _bezierA = new THREE.Vector3();
const _bezierB = new THREE.Vector3();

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
}) => {
  void _gargantua; // reserved for future use; transition is driven by transitionTRef
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const starsRef = useRef<THREE.Points>(null);
  const gasRef = useRef<THREE.Points>(null);
  const glowRef = useRef<THREE.Points>(null);
  const hoveredIdx = useRef(-1);
  const { raycaster, pointer, camera } = useThree();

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
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(sim.vfxColors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    return geo;
  }, [sim]);

  const vfxMat = useMemo(() => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: starSmallTex },
        uOpacity: { value: 0 },
      },
      vertexShader: `
        attribute float aSize;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (300.0 / -mvPos.z);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uOpacity;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(vColor * tex.rgb, tex.a * uOpacity);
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
    if (starsRef.current) {
      if (physicsActive) {
        const pos = starsRef.current.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < BODYCOUNT_VFX; i++) {
          pos.setXYZ(i, sim.bodiesVfx[i].position.x, sim.bodiesVfx[i].position.y, sim.bodiesVfx[i].position.z);
        }
        pos.needsUpdate = true;
      }
      (starsRef.current.material as THREE.ShaderMaterial).uniforms.uOpacity.value = cfg.vfxOpacity * galaxyWeight;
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
    const t = elapsedRef.current;

    // Interpolated disc spacing
    const currentSpacing = DISC_SPACING + (DISC_SPACING_EXPANDED - DISC_SPACING) * exp;
    // Orb scale multiplier: small when blended, large when showing colors
    const orbScaleMult = 1 + exp * 3; // 1x → 4x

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

        // Orbital position
        const currentAngle = p.angle + p.speed * t;
        const currentRadius = p.radius + Math.sin(t * p.radiusWobbleFreq + p.radiusWobblePhase) * p.radiusWobbleAmp;
        const x = Math.cos(currentAngle) * currentRadius;
        const z = Math.sin(currentAngle) * currentRadius;
        const y = layerY + Math.sin(t * p.yWobbleFreq + p.yWobblePhase) * p.yWobbleAmp;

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

        let s = instanceScales[i] * orbScaleMult;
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
          computeRingOrbitPosition(assignment, t, _ringPos);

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
        }

        dummy.makeTranslation(_finalPos.x, _finalPos.y, _finalPos.z);
        dummy.scale(new THREE.Vector3(s, s, s));
        meshRef.current.setMatrixAt(i, dummy);
      }

      meshRef.current.instanceMatrix.needsUpdate = true;
      if (needsColorUpdate) meshRef.current.instanceColor!.needsUpdate = true;
    }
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
    </group>
  );
};


export default SongGalaxy;
