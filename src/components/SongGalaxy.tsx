import React, { useRef, useMemo, useCallback, useEffect, useState } from 'react';
import { useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { Song, emotionColors, getNodeSize } from '@/data/mockSongs';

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
  onExamine?: (emotion: string, color: string, songs: Song[]) => void;
}

const sharedSphereGeo = new THREE.SphereGeometry(1, 16, 16);

const SongGalaxy: React.FC<SongGalaxyProps> = ({
  songs,
  onSongClick,
  onSongHover,
  selectedSongId,
  highlightedEmotion,
}) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const starsRef = useRef<THREE.Points>(null);
  const gasRef = useRef<THREE.Points>(null);
  const glowRef = useRef<THREE.Points>(null);
  const hoveredIdx = useRef(-1);
  const { raycaster, pointer, camera } = useThree();

  // ── Controls state ──────────────────────────────────────────────
  // Exposed via window for the control panel
  const configRef = useRef({
    gScale: 0.5,
    starOpacity: 0,
    vfxOpacity: 0,
    gasOpacity: 0.18,
    gasSize: 900,
    starSize: 140,
    vfxSize: 80,
    timeScale: 1e9,
    autoRotate: true,
  });

  // Expose config to window for HTML controls
  useEffect(() => {
    (window as any).__galaxyConfig = configRef.current;
  }, []);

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

    // Color arrays — distance-based gradient: white core → blue/purple edges
    const side = 4300;
    const maxDist = side * 0.6; // effective galaxy radius for color gradient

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

    return { bodies, bodiesVfx, bodiesGas, gravityMain, gravityVfx, gravityGas, starColors, vfxColors, gasColors };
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

  // ── Song orbs mapped to large star positions ────────────────────
  const sortedSongs = useMemo(() =>
    [...songs].sort((a, b) => a.primaryEmotion.localeCompare(b.primaryEmotion)),
  [songs]);

  // Map songs to body indices (wrap around if more songs than bodies)
  const songBodyMap = useMemo(() =>
    sortedSongs.map((_, i) => NUM_BLACKHOLES + (i % (BODYCOUNT - NUM_BLACKHOLES))),
  [sortedSongs]);

  const instanceScales = useMemo(() =>
    sortedSongs.map(s => getNodeSize(s.energy)),
  [sortedSongs]);

  // Init instanced mesh
  const initialized = useRef(false);
  useEffect(() => {
    if (!meshRef.current) return;
    const dummy = new THREE.Matrix4();
    const colors = new Float32Array(sortedSongs.length * 3);
    const color = new THREE.Color();

    for (let i = 0; i < sortedSongs.length; i++) {
      const body = sim.bodies[songBodyMap[i]];
      const s = instanceScales[i];
      dummy.makeTranslation(body.position.x, body.position.y, body.position.z);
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
  }, [sortedSongs, songBodyMap, instanceScales, sim]);

  // ── Physics + render loop ───────────────────────────────────────
  const accFarDt = useRef(0);
  const updateCounter = useRef(0);

  useFrame((_state, delta) => {
    const cfg = configRef.current;
    const dt = Math.min(1 / 60, delta) * cfg.timeScale;
    const gConst = cfg.gScale * G;

    const farPerFrame = Math.max(1, Math.ceil(BODYCOUNT / (120 * 2)));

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

    // Ramp gravity + opacity (from reference)
    if (updateCounter.current === 0 && cfg.gScale < 2.0) {
      cfg.gScale += 0.05;
      cfg.starOpacity = Math.min(1, cfg.starOpacity + 0.034);
      cfg.vfxOpacity = Math.min(1, cfg.vfxOpacity + 0.034);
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

    // Update VFX star positions
    if (starsRef.current) {
      const pos = starsRef.current.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < BODYCOUNT_VFX; i++) {
        pos.setXYZ(i, sim.bodiesVfx[i].position.x, sim.bodiesVfx[i].position.y, sim.bodiesVfx[i].position.z);
      }
      pos.needsUpdate = true;
      (starsRef.current.material as THREE.ShaderMaterial).uniforms.uOpacity.value = cfg.vfxOpacity;
    }

    // Update glow sprite positions (behind song orbs)
    if (glowRef.current) {
      const pos = glowRef.current.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < BODYCOUNT; i++) {
        pos.setXYZ(i, sim.bodies[i].position.x, sim.bodies[i].position.y, sim.bodies[i].position.z);
      }
      pos.needsUpdate = true;
      (glowRef.current.material as THREE.PointsMaterial).opacity = cfg.starOpacity;
    }

    // Update gas positions
    if (gasRef.current) {
      const pos = gasRef.current.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < BODYCOUNT_GAS; i++) {
        pos.setXYZ(i, sim.bodiesGas[i].position.x, sim.bodiesGas[i].position.y, sim.bodiesGas[i].position.z);
      }
      pos.needsUpdate = true;
      (gasRef.current.material as THREE.PointsMaterial).opacity = cfg.gasOpacity;
      (gasRef.current.material as THREE.PointsMaterial).size = cfg.gasSize;
    }

    // Update song orb positions
    if (meshRef.current && initialized.current && meshRef.current.instanceColor) {
      const dummy = new THREE.Matrix4();
      const color = new THREE.Color();
      let needsColorUpdate = false;

      for (let i = 0; i < sortedSongs.length; i++) {
        const body = sim.bodies[songBodyMap[i]];
        const song = sortedSongs[i];
        const isSelected = song.id === selectedSongId;
        const isDimmed = highlightedEmotion ? song.primaryEmotion !== highlightedEmotion : false;
        const isHovered = i === hoveredIdx.current;

        if (isSelected) color.set('#ffffff');
        else {
          color.set(emotionColors[song.primaryEmotion] || '#ffffff');
          if (isDimmed) color.multiplyScalar(0.15);
          else if (isHovered) color.lerp(new THREE.Color('#ffffff'), 0.3);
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

        let s = instanceScales[i];
        if (isSelected) s *= 1.8;
        else if (isHovered) s *= 1.3;
        else if (isDimmed) s *= 0.6;

        dummy.makeTranslation(body.position.x, body.position.y, body.position.z);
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
        <meshBasicMaterial transparent opacity={0.9} toneMapped={false} />
      </instancedMesh>
    </group>
  );
};

// ── Control Panel (HTML overlay) ────────────────────────────────────

export const GalaxyControls: React.FC = () => {
  const [, setTick] = useState(0);
  const refresh = () => setTick(t => t + 1);

  const cfg = (window as any).__galaxyConfig;
  if (!cfg) return null;

  return (
    <div className="absolute bottom-4 right-4 z-20 backdrop-blur-md bg-black/50 border border-white/20 rounded-lg p-3 font-mono text-xs text-white/80 w-56">
      <div className="text-white/50 text-[10px] uppercase tracking-wider mb-2">Galaxy Controls</div>

      <label className="flex justify-between items-center mb-1">
        <span>Gravity</span>
        <input type="range" min="0.1" max="10" step="0.1"
          defaultValue={cfg.gScale}
          onChange={e => { cfg.gScale = +e.target.value; refresh(); }}
          className="w-24 h-1 accent-white/60"
        />
      </label>

      <label className="flex justify-between items-center mb-1">
        <span>Gas Opacity</span>
        <input type="range" min="0" max="0.5" step="0.01"
          defaultValue={cfg.gasOpacity}
          onChange={e => { cfg.gasOpacity = +e.target.value; refresh(); }}
          className="w-24 h-1 accent-white/60"
        />
      </label>

      <label className="flex justify-between items-center mb-1">
        <span>Gas Size</span>
        <input type="range" min="100" max="2000" step="50"
          defaultValue={cfg.gasSize}
          onChange={e => { cfg.gasSize = +e.target.value; refresh(); }}
          className="w-24 h-1 accent-white/60"
        />
      </label>

      <label className="flex justify-between items-center mb-1">
        <span>Stars</span>
        <input type="range" min="0" max="1" step="0.05"
          defaultValue={cfg.vfxOpacity}
          onChange={e => { cfg.vfxOpacity = +e.target.value; refresh(); }}
          className="w-24 h-1 accent-white/60"
        />
      </label>

      <label className="flex justify-between items-center mb-1">
        <span>Time Scale</span>
        <input type="range" min="1e8" max="5e9" step="1e8"
          defaultValue={cfg.timeScale}
          onChange={e => { cfg.timeScale = +e.target.value; refresh(); }}
          className="w-24 h-1 accent-white/60"
        />
      </label>
    </div>
  );
};

export default SongGalaxy;
