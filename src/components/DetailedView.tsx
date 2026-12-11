import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, Lightformer, MeshTransmissionMaterial, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { Song, emotionColors } from '@/data/mockSongs';

/**
 * Detailed mode: the emotion color panels stand turned to the side in a row,
 * all sealed inside one block of frosted glass, like ice, on black. The glass
 * blurs and splits color across neighboring panels. Drag to look around a little. Clicking a block swings it to face you
 * and pulls it in until its color fills the screen, then hands off to the
 * regular examine view (same color, same grid) with no flash in between.
 */

interface DetailedViewProps {
  songs: Song[];
  onOpen: (emotion: string, color: string, songs: Song[]) => void;
  onBack: () => void;
  visited: Set<string>; // emotions opened this visit (cleared on reload)
}

const PANEL_W = 3;
const PANEL_H = 2.1;
const ROW_TURN = -0.75;     // radians: the sideways angle in the row
const CAM_Z = 15;
const FOV = 35;
const MAX_YAW = 0.38;       // drag limits, radians
const MAX_PITCH = 0.18;
const OPEN_S = 1.0;        // seconds for the open move

function gridLayout(n: number, w: number, h: number, pad: number) {
  const aw = w - pad * 2, ah = h - pad * 2;
  const cols = Math.max(1, Math.ceil(Math.sqrt(n * aw / ah)));
  const rows = Math.ceil(n / cols);
  const cell = Math.min(aw / cols, ah / rows);
  return { cols, cell, ox: pad + (aw - cell * cols) / 2, oy: pad + (ah - cell * rows) / 2 };
}

function makePanelTexture(color: string, count: number, visited: boolean) {
  const w = 1024, h = Math.round(1024 * PANEL_H / PANEL_W);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  const L = gridLayout(count, w, h, 48);
  const r = Math.min(26, Math.max(1.2, L.cell * 0.3));
  ctx.fillStyle = '#000';
  for (let i = 0; i < count; i++) {
    ctx.beginPath();
    ctx.arc(L.ox + (i % L.cols + 0.5) * L.cell, L.oy + (Math.floor(i / L.cols) + 0.5) * L.cell, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Opened this visit: a white frame marks it.
  if (visited) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 22;
    ctx.strokeRect(11, 11, w - 22, h - 22);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

interface PanelProps {
  emotion: string;
  visited: boolean;
  color: string;
  count: number;
  rowX: number;
  hovered: boolean;
  opening: boolean;
  onHover: (e: string | null) => void;
  onPick: () => void;
  dragMoved: React.MutableRefObject<boolean>;
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

/** One color panel standing sideways inside the shared glass slab. */
const Panel: React.FC<PanelProps> = ({ emotion, visited, color, count, rowX, hovered, opening, onHover, onPick, dragMoved }) => {
  const group = useRef<THREE.Group>(null);
  const tex = useMemo(() => makePanelTexture(color, count, visited), [color, count, visited]);
  useEffect(() => () => tex.dispose(), [tex]);
  useFrame((_state, delta) => {
    const g = group.current;
    if (!g) return;
    if (opening) return; // stays put; the screen fades to black, then to its color
    const k = 1 - Math.exp(-7 * delta);
    g.position.x += (rowX - g.position.x) * k;
    // Hovered and already-opened panels sit lifted and turned toward you.
    const up = hovered || visited;
    g.position.y += ((up ? 0.1 : 0) - g.position.y) * k;
    g.position.z += ((up ? 0.25 : 0) - g.position.z) * k;
    _q.setFromEuler(_e.set(0, up ? ROW_TURN * 0.7 : ROW_TURN, 0));
    g.quaternion.slerp(_q, k);
  });

  return (
    <group ref={group} position={[rowX, 0, 0]} rotation={[0, ROW_TURN, 0]}>
      <mesh
        onPointerOver={(e) => { e.stopPropagation(); onHover(emotion); }}
        onPointerOut={(e) => { e.stopPropagation(); onHover(null); }}
        onClick={(e) => { e.stopPropagation(); if (!dragMoved.current) onPick(); }}
      >
        <planeGeometry args={[PANEL_W, PANEL_H]} />
        <meshBasicMaterial map={tex} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
};

/** The single block of frosted glass every panel sits in. */
const GlassSlab: React.FC<{ length: number; fadeOut: boolean }> = ({ length, fadeOut }) => {
  const ref = useRef<THREE.Mesh>(null);
  useFrame((_s, delta) => {
    // When a panel opens, the slab sinks back a touch so the panel clears it cleanly.
    if (ref.current) ref.current.position.z += ((fadeOut ? -1.2 : 0) - ref.current.position.z) * (1 - Math.exp(-4 * delta));
  });
  const depth = PANEL_W * Math.sin(Math.abs(ROW_TURN)) + 1.5;
  return (
    <RoundedBox ref={ref} args={[length, PANEL_H + 1.0, depth]} radius={0.35} smoothness={5} raycast={() => null}>
      <MeshTransmissionMaterial
        samples={8}
        resolution={1024}
        transmission={1}
        thickness={2.6}
        roughness={0.15}
        ior={1.18}
        chromaticAberration={0.32}
        anisotropy={0.3}
        distortion={0.2}
        distortionScale={0.35}
        temporalDistortion={0.03}
        clearcoat={1}
        clearcoatRoughness={0.2}
        attenuationColor="#eef7ff"
        attenuationDistance={8}
        color="#f6fbff"
        background={new THREE.Color('#000000')}
      />
    </RoundedBox>
  );
};

/** Drag to swing the camera a little around the row; the cursor adds a faint parallax. */
const CameraRig: React.FC<{ view: React.MutableRefObject<{ yaw: number; pitch: number; px: number; py: number }>; frozen: boolean }> = ({ view, frozen }) => {
  const cur = useRef({ yaw: 0, pitch: 0 });
  useFrame(({ camera }, delta) => {
    if (frozen) return;
    const v = view.current;
    const k = 1 - Math.exp(-3.5 * delta);
    cur.current.yaw += (v.yaw + v.px * 0.06 - cur.current.yaw) * k;
    cur.current.pitch += (v.pitch - v.py * 0.04 - cur.current.pitch) * k;
    const { yaw, pitch } = cur.current;
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * CAM_Z, Math.sin(pitch) * CAM_Z, Math.cos(yaw) * Math.cos(pitch) * CAM_Z);
    camera.lookAt(0, 0, 0);
  });
  return null;
};

const OpenClock: React.FC<{ opening: string | null; openStart: React.MutableRefObject<number>; onProgress: (p: number) => void }> = ({ opening, openStart, onProgress }) => {
  const started = useRef(false);
  useFrame((state) => {
    if (!opening) { started.current = false; return; }
    if (!started.current) { openStart.current = state.clock.elapsedTime; started.current = true; }
    onProgress(Math.min(1, (state.clock.elapsedTime - openStart.current) / OPEN_S));
  });
  return null;
};

const DetailedView: React.FC<DetailedViewProps> = ({ songs, onOpen, onBack, visited }) => {
  const [hovered, setHovered] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [aspect, setAspect] = useState(window.innerWidth / window.innerHeight);
  const veil = useRef<HTMLDivElement>(null);
  const blackVeil = useRef<HTMLDivElement>(null);
  const openStart = useRef(Infinity);
  const handedOff = useRef(false);
  // Start a little above and to the side, so the glass reads as a deep block on load.
  const view = useRef({ yaw: 0.36, pitch: 0.16, px: 0, py: 0 });
  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const dragMoved = useRef(false);
  const [grabbing, setGrabbing] = useState(false);

  useEffect(() => {
    const on = () => setAspect(window.innerWidth / window.innerHeight);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  const groups = useMemo(() => {
    const g = songs.reduce((acc, s) => { (acc[s.primaryEmotion] ||= []).push(s); return acc; }, {} as Record<string, Song[]>);
    return Object.entries(g).sort((a, b) => b[1].length - a[1].length);
  }, [songs]);

  // Spread the row across ~80% of the visible width at the row's depth.
  const n = groups.length;
  const visW = 2 * CAM_Z * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * aspect;
  // Fixed spacing with a little air between blocks; shrink the whole row on narrow screens.
  const step = 1.55;
  const slabLen = (n - 1) * step + PANEL_W * Math.cos(ROW_TURN) + 1.0;
  const rowScale = Math.min(1, (visW * 0.88) / slabLen);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !opening) onBack(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, opening]);

  const pick = (emotion: string) => {
    if (opening) return;
    setHovered(null);
    setOpening(emotion);
  };

  // While opening, the screen fills with the emotion's color over the last
  // part of the move, then the examine view (same color background) takes over.
  const onProgress = (p: number) => {
    if (blackVeil.current) blackVeil.current.style.opacity = String(THREE.MathUtils.smoothstep(p, 0, 0.4));
    if (veil.current) veil.current.style.opacity = String(THREE.MathUtils.smoothstep(p, 0.5, 1));
    if (p >= 1 && !handedOff.current && opening) {
      handedOff.current = true;
      const list = groups.find(([e]) => e === opening)?.[1] ?? [];
      onOpen(opening, emotionColors[opening] || '#ffffff', list);
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (opening) return;
    drag.current = { x: e.clientX, y: e.clientY, yaw: view.current.yaw, pitch: view.current.pitch };
    dragMoved.current = false;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (opening) return;
    view.current.px = (e.clientX / window.innerWidth - 0.5) * 2;
    view.current.py = (e.clientY / window.innerHeight - 0.5) * 2;
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) { dragMoved.current = true; setGrabbing(true); }
    view.current.yaw = THREE.MathUtils.clamp(d.yaw - dx * 0.0022, -MAX_YAW, MAX_YAW);
    view.current.pitch = THREE.MathUtils.clamp(d.pitch + dy * 0.0016, -MAX_PITCH, MAX_PITCH);
  };
  const onPointerUp = () => { drag.current = null; setGrabbing(false); };

  const openColor = opening ? emotionColors[opening] || '#ffffff' : '#000';

  return (
    <div
      className="fixed inset-0 z-40 bg-black font-mono select-none"
      style={{ cursor: grabbing ? 'grabbing' : hovered ? 'pointer' : 'grab' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
    >
      <Canvas
        dpr={[1, 1.75]}
        camera={{ position: [0, 0, CAM_Z], fov: FOV }}
        gl={{ antialias: true }}
        onCreated={({ gl }) => { gl.toneMapping = THREE.ACESFilmicToneMapping; }}
      >
        <color attach="background" args={['#000000']} />
        <Suspense fallback={null}>
          <Environment resolution={256} frames={1}>
            <Lightformer form="rect" intensity={2.2} position={[0, 6, 4]} scale={[14, 2, 1]} rotation-x={Math.PI / 2} />
            <Lightformer form="rect" intensity={1.4} position={[-8, 1, 3]} scale={[2, 8, 1]} rotation-y={Math.PI / 2} />
            <Lightformer form="rect" intensity={1.4} position={[8, -1, 3]} scale={[2, 8, 1]} rotation-y={-Math.PI / 2} />
            <Lightformer form="ring" intensity={0.8} position={[0, 0, 10]} scale={6} />
          </Environment>
          <group scale={rowScale}>
            <GlassSlab length={slabLen} fadeOut={!!opening} />
            {groups.map(([emotion, list], i) => (
              <Panel
                key={emotion}
                visited={visited.has(emotion)}
                emotion={emotion}
                color={emotionColors[emotion] || '#ffffff'}
                count={list.length}
                rowX={(i - (n - 1) / 2) * step}
                hovered={hovered === emotion}
                opening={opening === emotion}
                onHover={(e) => !opening && setHovered(e)}
                onPick={() => pick(emotion)}
                dragMoved={dragMoved}
              />
            ))}
          </group>
        </Suspense>
        <CameraRig view={view} frozen={!!opening} />
        <OpenClock opening={opening} openStart={openStart} onProgress={onProgress} />
      </Canvas>

      {/* Open: the view fades to black, then to the emotion's color; then the dots come up */}
      <div ref={blackVeil} className="absolute inset-0 pointer-events-none bg-black" style={{ opacity: 0 }} />
      <div ref={veil} className="absolute inset-0 pointer-events-none" style={{ backgroundColor: openColor, opacity: 0 }} />

      {!opening && (
        <button
          onClick={(e) => { e.stopPropagation(); onBack(); }}
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-28 md:top-20 left-4 w-56 z-10 backdrop-blur-md bg-white/20 border border-white/10 rounded-lg px-4 py-2.5 text-xs text-white hover:bg-white/30 transition-colors text-left"
        >
          ← Back to galaxy
        </button>
      )}

      {!opening && (
        <div className="absolute bottom-5 left-5 text-sm min-h-[40px] pointer-events-none">
          {hovered ? (
            <>
              <div className="text-white">{hovered}</div>
              <div className="text-white/50">{groups.find(([e]) => e === hovered)?.[1].length} songs</div>
            </>
          ) : (
            <div className="text-white/40 text-xs">Drag to look around · click a color to open it</div>
          )}
        </div>
      )}
    </div>
  );
};

export default DetailedView;
