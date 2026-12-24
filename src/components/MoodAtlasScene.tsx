import React, { useState, useRef, useEffect, useCallback, useMemo, Component, ErrorInfo, ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, Billboard } from '@react-three/drei';
import { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import SongGalaxy from './SongGalaxy';
import EmotionSidebar from './EmotionSidebar';
import CityGalaxies from './CityGalaxies';
import SongDetailPanel from './SongDetailPanel';
import { Song } from '@/data/mockSongs';
import { CityCluster, CityChartSong } from '@/data/cityChartData';
import { ViewMode } from './Header';
import { SecurityManager } from '@/utils/security';
import CRTPostProcessing from './CRTPostProcessing';
import GargantuaBackground from './GargantuaBackground';
import * as THREE from 'three';

// Error boundary for Canvas/Three.js errors
interface CanvasErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface CanvasErrorBoundaryState {
  hasError: boolean;
}

class CanvasErrorBoundary extends Component<CanvasErrorBoundaryProps, CanvasErrorBoundaryState> {
  constructor(props: CanvasErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(_error: Error): CanvasErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _errorInfo: ErrorInfo): void {
    // Errors are already logged by React in development
    // In production, could send to error tracking service here
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback || (
        <div className="w-full h-full flex items-center justify-center bg-gray-900">
          <div className="text-center p-8">
            <h2 className="text-white font-mono text-xl mb-4">3D Visualization Error</h2>
            <p className="text-gray-400 font-mono text-sm mb-4">
              Unable to render the 3D scene. This may be due to WebGL compatibility issues.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-white text-black font-mono text-sm rounded hover:bg-gray-200 transition-colors"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

// Grid orb for examine mode - with hover and selection effects
const GridOrb: React.FC<{
  song: Song;
  x: number;
  y: number;
  isSelected: boolean;
  onSongClick?: (song: Song) => void;
  onSongHover?: (song: Song | null) => void;
  appearDelay?: number; // seconds; when set, the orb pops up after this delay
  visited?: boolean;     // opened earlier this visit: stays white
}> = ({ song, x, y, isSelected, onSongClick, onSongHover, appearDelay, visited }) => {
  const [hovered, setHovered] = useState(false);
  const pulseRef = useRef<THREE.Mesh>(null);
  const appearRef = useRef<THREE.Group>(null);
  const appearT0 = useRef<number | null>(null);
  const appearing = useRef(appearDelay !== undefined);

  useFrame((state) => {
    if (appearing.current && appearRef.current) {
      if (appearT0.current === null) appearT0.current = state.clock.elapsedTime;
      // Each dot flies in from deep space to its spot, like stars rushing past.
      const p = Math.min(1, Math.max(0, (state.clock.elapsedTime - appearT0.current - (appearDelay ?? 0)) / 0.8));
      const e = 1 - Math.pow(1 - p, 3);
      appearRef.current.scale.setScalar(p <= 0 ? 0.0001 : 1);
      appearRef.current.position.z = -420 * (1 - e);
      if (p >= 1) { appearing.current = false; appearRef.current.position.z = 0; }
    }
    // Skip animation logic entirely when not selected (performance optimization)
    if (!isSelected) return;

    // Animate pulse for selected orb
    if (pulseRef.current) {
      const pulse = Math.sin(state.clock.elapsedTime * 3) * 0.5 + 0.5;
      const pulseScale = 1.5 + pulse * 1.5;
      pulseRef.current.scale.set(pulseScale, pulseScale, pulseScale);
      const material = pulseRef.current.material as THREE.MeshBasicMaterial;
      material.opacity = 0.3 - pulse * 0.25;
    }
  });

  const handlePointerOver = () => {
    setHovered(true);
    onSongHover?.(song);
  };

  const handlePointerOut = () => {
    setHovered(false);
    onSongHover?.(null);
  };

  return (
    <group position={[x, y, 0]} ref={appearRef} scale={appearDelay !== undefined ? 0.0001 : 1}>
      <mesh
        onClick={() => onSongClick?.(song)}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
      >
        <sphereGeometry args={[0.4, 16, 16]} />
        <meshBasicMaterial
          color={isSelected || visited ? '#ffffff' : '#000000'}
          transparent
          opacity={1}
        />
      </mesh>

      {/* Hover ring outline - Billboard keeps it facing camera */}
      {hovered && !isSelected && (
        <Billboard>
          <mesh>
            <ringGeometry args={[0.64, 0.72, 32]} />
            <meshBasicMaterial
              color="#000000"
              transparent
              opacity={0.6}
              side={2}
            />
          </mesh>
        </Billboard>
      )}

      {/* Selected pulse effect - radiating sphere */}
      {isSelected && (
        <mesh ref={pulseRef}>
          <sphereGeometry args={[0.4, 16, 16]} />
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={0.3}
          />
        </mesh>
      )}
    </group>
  );
};

// Examine grid - songs arranged in a flat grid
const ExamineGrid: React.FC<{
  songs: Song[];
  onSongClick?: (song: Song) => void;
  onSongHover?: (song: Song | null) => void;
  selectedSongId?: string;
  appear?: boolean;
  visitedSongIds?: Set<string>;
}> = ({ songs, onSongClick, onSongHover, selectedSongId, appear, visitedSongIds }) => {
  const cols = Math.ceil(Math.sqrt(songs.length));
  const spacing = 1.5;
  const offsetX = (cols * spacing) / 2;
  const offsetY = (Math.ceil(songs.length / cols) * spacing) / 2;

  return (
    <group>
      {songs.map((song, index) => {
        const row = Math.floor(index / cols);
        const col = index % cols;
        const x = col * spacing - offsetX + spacing / 2;
        const y = -row * spacing + offsetY - spacing / 2;
        const isSelected = song.id === selectedSongId;

        return (
          <GridOrb
            key={song.id}
            song={song}
            x={x}
            y={y}
            isSelected={isSelected}
            visited={!!visitedSongIds?.has(song.id)}
            onSongClick={onSongClick}
            onSongHover={onSongHover}
            // Random arrival order (stable per position), spread over ~1.1s.
            appearDelay={appear ? 0.1 + 1.1 * (((Math.sin(index * 12.9898 + 78.233) * 43758.5453) % 1 + 1) % 1) : undefined}
          />
        );
      })}
    </group>
  );
};

// Fade group for smooth transitions with tilt
const FadeGroup: React.FC<{
  visible: boolean;
  children: React.ReactNode;
  tilt?: boolean;
  fadeOutSpeed?: number;
}> = ({ visible, children, tilt = false, fadeOutSpeed = 0.2 }) => {
  const groupRef = useRef<THREE.Group>(null);
  const [shouldRender, setShouldRender] = useState(visible);
  const targetOpacity = visible ? 1 : 0;
  const targetRotation = visible ? 0 : (tilt ? 0.3 : 0);

  useEffect(() => {
    if (visible) setShouldRender(true);
  }, [visible]);

  useFrame(() => {
    if (!groupRef.current) return;

    // Tilt animation
    if (tilt) {
      groupRef.current.rotation.x += (targetRotation - groupRef.current.rotation.x) * 0.1;
    }

    let allFaded = true;
    // Faster fade out, normal fade in
    const fadeSpeed = visible ? 0.1 : fadeOutSpeed;

    groupRef.current.traverse((child) => {
      if ((child as THREE.Mesh).material) {
        const material = (child as THREE.Mesh).material as THREE.Material;
        if ('opacity' in material) {
          const currentOpacity = material.opacity;
          const newOpacity = currentOpacity + (targetOpacity - currentOpacity) * fadeSpeed;
          material.opacity = newOpacity;
          material.transparent = true;

          if (Math.abs(newOpacity - targetOpacity) > 0.01) {
            allFaded = false;
          }
        }
      }
    });

    if (!visible && allFaded) {
      setShouldRender(false);
    }
  });

  if (!shouldRender) return null;

  return <group ref={groupRef} rotation={[tilt && !visible ? 0.3 : 0, 0, 0]}>{children}</group>;
};

// Fires callback after scene has settled (a few frames in, to avoid initial color flash)
const SceneReadyNotifier: React.FC<{ onReady?: () => void }> = ({ onReady }) => {
  const called = useRef(false);
  const frameCount = useRef(0);
  useFrame(() => {
    if (!called.current && onReady) {
      frameCount.current++;
      // Wait a few frames for materials/colors to initialize
      if (frameCount.current > 10) {
        called.current = true;
        onReady();
      }
    }
  });
  return null;
};

// Linear zoom: moves camera + target forward along look direction at constant speed.
// Replaces OrbitControls' logarithmic dolly which slows as you approach the target.
const LinearZoom: React.FC<{
  controlsRef: React.MutableRefObject<OrbitControlsImpl | null>;
  wheelSpeed?: number;
  pinchSpeed?: number;
  maxIn?: number;
  maxOut?: number;
  resetKey?: string | number;
  disabled?: boolean;
}> = ({ controlsRef, wheelSpeed = 2, pinchSpeed = 3, maxIn = 60, maxOut = 30, resetKey, disabled }) => {
  const { gl } = useThree();
  const traveled = useRef(0);

  // Reset travel distance when mode/camera changes
  useEffect(() => {
    traveled.current = 0;
  }, [resetKey]);

  const applyZoomDelta = useCallback((delta: number, speed: number) => {
    if (!controlsRef.current || disabled) return;

    const cam = controlsRef.current.object;
    const direction = new THREE.Vector3();
    cam.getWorldDirection(direction);

    // Scale speed by distance from target — fast when far, precise when close
    const dist = cam.position.distanceTo(controlsRef.current.target);
    const scaledSpeed = speed * Math.max(0.5, dist / 120);
    let scaledDelta = delta * scaledSpeed;

    // Clamp: positive = zoomed in, negative = zoomed out
    const next = traveled.current + scaledDelta;
    if (next > maxIn) scaledDelta = maxIn - traveled.current;
    if (next < -maxOut) scaledDelta = -maxOut - traveled.current;
    if (Math.abs(scaledDelta) < 0.01) return;

    traveled.current += scaledDelta;
    cam.position.addScaledVector(direction, scaledDelta);
    controlsRef.current.target.addScaledVector(direction, scaledDelta);
    controlsRef.current.update();
  }, [controlsRef, maxIn, maxOut, disabled]);

  // Mouse wheel zoom
  useEffect(() => {
    const canvas = gl.domElement;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      applyZoomDelta(e.deltaY > 0 ? -1 : 1, wheelSpeed);
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [gl, applyZoomDelta, wheelSpeed]);

  // Touch pinch zoom
  useEffect(() => {
    const canvas = gl.domElement;
    let lastPinchDist = 0;

    const getTouchDist = (e: TouchEvent) => {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      return Math.sqrt(dx * dx + dy * dy);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        lastPinchDist = getTouchDist(e);
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || disabled) return;

      const dist = getTouchDist(e);
      const diff = dist - lastPinchDist;
      lastPinchDist = dist;

      // Convert pixel distance change to zoom: spread = zoom in, pinch = zoom out
      if (Math.abs(diff) > 1) {
        applyZoomDelta(diff * 0.02, pinchSpeed);
      }
    };

    const handleTouchEnd = () => {
      lastPinchDist = 0;
    };

    canvas.addEventListener('touchstart', handleTouchStart, { passive: true });
    canvas.addEventListener('touchmove', handleTouchMove, { passive: true });
    canvas.addEventListener('touchend', handleTouchEnd, { passive: true });
    return () => {
      canvas.removeEventListener('touchstart', handleTouchStart);
      canvas.removeEventListener('touchmove', handleTouchMove);
      canvas.removeEventListener('touchend', handleTouchEnd);
    };
  }, [gl, applyZoomDelta, pinchSpeed]);

  return null;
};

// Camera animation helper with smooth easing
const CameraAnimator: React.FC<{
  targetPosition: THREE.Vector3 | null;
  targetLookAt: THREE.Vector3 | null;
  controlsRef: React.MutableRefObject<OrbitControlsImpl | null>;
  onComplete: () => void;
}> = ({ targetPosition, targetLookAt, controlsRef, onComplete }) => {
  useFrame(({ camera }) => {
    if (targetPosition && targetLookAt) {
      const positionDistance = camera.position.distanceTo(targetPosition);

      // Fast, smooth lerp
      camera.position.lerp(targetPosition, 0.08);

      if (controlsRef.current) {
        controlsRef.current.target.lerp(targetLookAt, 0.08);
        controlsRef.current.update();
      }

      // Check completion
      const targetDistance = controlsRef.current
        ? controlsRef.current.target.distanceTo(targetLookAt)
        : Infinity;

      if (positionDistance < 0.5 && targetDistance < 0.5) {
        camera.position.copy(targetPosition);
        if (controlsRef.current) {
          controlsRef.current.target.copy(targetLookAt);
          controlsRef.current.update();
        }
        onComplete();
      }
    }
  });

  return null;
};

// Transition driver: smoothly lerps a 0→1 scalar ref toward the target value.
// Must live inside <Canvas> because useFrame only runs in the R3F tree.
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

// Watches transitionTRef and calls onChange whenever the mid-transition threshold
// is crossed, so CRT can mount/unmount in response (ref values don't trigger
// React rerenders on their own).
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

// Starfield cubemap skybox — Solar System Scope 8K converted to cubemap faces (CC-BY 4.0)
const StarfieldSkybox: React.FC<{ visible: boolean }> = ({ visible }) => {
  const { scene } = useThree();

  useEffect(() => {
    if (!visible) {
      scene.background = null;
      return;
    }
    const loader = new THREE.CubeTextureLoader();
    loader.setPath(`${import.meta.env.BASE_URL}starfield/`);
    const tex = loader.load(['px.jpg', 'nx.jpg', 'py.jpg', 'ny.jpg', 'pz.jpg', 'nz.jpg']);
    tex.colorSpace = THREE.SRGBColorSpace;
    scene.background = tex;
    return () => { scene.background = null; };
  }, [visible, scene]);

  return null;
};

interface ExamineMode {
  emotion: string;
  color: string;
  songs: Song[];
  instant?: boolean; // opened from Detailed: no camera fly-in, dots pop up in place
}

interface CityExamineMode {
  city: CityCluster;
  songs: CityChartSong[];
}

// Helper to convert CityChartSong to Song for components that expect Song type
const cityChartSongToSong = (cityChartSong: CityChartSong): Song => ({
  id: cityChartSong.id,
  title: cityChartSong.title,
  artist: cityChartSong.artist,
  album: cityChartSong.album,
  energy: cityChartSong.energy,
  primaryEmotion: cityChartSong.primaryEmotion,
  emotionScores: cityChartSong.emotionScores,
  previewUrl: cityChartSong.previewUrl,
  duration: cityChartSong.duration,
  genre: cityChartSong.genre,
  year: cityChartSong.year,
});

interface MoodAtlasSceneProps {
  songs: Song[];
  resetTrigger?: number;
  examineMode?: ExamineMode | null;
  onExamine?: (emotion: string, color: string, songs: Song[]) => void;
  selectedSong?: Song | null;
  onSongSelect?: (song: Song | null) => void;
  // City Galaxies props
  viewMode?: ViewMode;
  cityCharts?: CityCluster[];
  cityExamineMode?: CityExamineMode | null;
  onCityExamine?: (cluster: CityCluster) => void;
  selectedCitySong?: CityChartSong | null;
  onCitySongSelect?: (song: CityChartSong | null) => void;
  onReady?: () => void;
  highlightedEmotion?: string | null;
  onHighlightEmotion?: (emotion: string | null) => void;
  showEmotionColors?: boolean;
  onToggleEmotionColors?: () => void;
  gargantua?: boolean;
  onOpenDetailed?: () => void;
  visitedSongIds?: Set<string>;
}

const MoodAtlasScene: React.FC<MoodAtlasSceneProps> = ({
  songs,
  resetTrigger,
  examineMode,
  onExamine,
  selectedSong,
  onSongSelect,
  // City Galaxies props
  viewMode = 'personal',
  cityCharts = [],
  cityExamineMode,
  onCityExamine,
  selectedCitySong,
  onCitySongSelect,
  onReady,
  highlightedEmotion,
  onHighlightEmotion,
  showEmotionColors,
  onToggleEmotionColors,
  gargantua = false,
  onOpenDetailed,
  visitedSongIds,
}) => {
  const [targetCameraPos, setTargetCameraPos] = useState<THREE.Vector3 | null>(null);
  const [targetLookAt, setTargetLookAt] = useState<THREE.Vector3 | null>(null);
  const [zoomResetCounter, setZoomResetCounter] = useState(0);
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const hoveredSongRef = useRef<Song | null>(null);
  const hoverInfoRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<HTMLDivElement>(null);
  const [sceneReady, setSceneReady] = useState(false);

  // Gargantua transition: 0 = galaxy, 1 = Gargantua. Frame-driven lerp via
  // <TransitionDriver /> mounted inside the Canvas below.
  const transitionTRef = useRef(0);
  const [crtGated, setCrtGated] = useState(false);

  // One-shot device check: on low-core machines we disable the photon ring +
  // second-intersection disk to halve the shader's fragment cost. No runtime
  // quality switching so visuals don't pop mid-session.
  const reducedGargantua = useMemo(() => {
    const cores = navigator.hardwareConcurrency ?? 4;
    return cores <= 4;
  }, []);


  const handleTimeUpdate = useCallback((wallTime: number, physicsActive: boolean) => {
    if (timerRef.current) {
      timerRef.current.textContent = `${wallTime.toFixed(1)}s${physicsActive ? '' : ' (frozen)'}`;
    }
  }, []);

  const handleExamine = (emotion: string, color: string, emotionSongs: Song[]) => {
    onExamine?.(emotion, color, emotionSongs);
    // Reset camera for grid view
    setTargetCameraPos(new THREE.Vector3(0, 0, 50));
    setTargetLookAt(new THREE.Vector3(0, 0, 0));
  };

  const handleSongClick = (song: Song) => {
    onSongSelect?.(song);
  };

  const handleSongHover = (song: Song | null) => {
    hoveredSongRef.current = song;
    // Update DOM directly without React re-render
    if (hoverInfoRef.current) {
      const isExamining = examineMode || cityExamineMode;
      if (song) {
        const titleColor = isExamining ? 'text-black' : 'text-white';
        const artistColor = isExamining ? 'text-black/60' : 'text-gray-400';
        // Sanitize external data to prevent XSS
        const safeTitle = SecurityManager.sanitizeInput(song.title);
        const safeArtist = SecurityManager.sanitizeInput(song.artist);
        hoverInfoRef.current.innerHTML = `
          <div style="cursor:pointer" onmouseenter="this.style.opacity='0.8'" onmouseleave="this.style.opacity='1'" >
            <div class="song-title ${titleColor} font-bold" style="display:inline-flex;align-items:center;gap:6px;transition:opacity 0.15s">${safeTitle}
              <svg style="color:${isExamining ? 'rgba(0,0,0,0.4)' : 'rgba(255,255,255,0.4)'}" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                <polyline points="15 3 21 3 21 9"></polyline>
                <line x1="10" y1="14" x2="21" y2="3"></line>
              </svg>
            </div>
            <div class="${artistColor}">${safeArtist}</div>
          </div>
        `;
      } else {
        // Keep last hovered song visible so user can click the text
      }
    }
  };

  // City handlers
  const handleCityClick = (cluster: CityCluster) => {
    onCityExamine?.(cluster);
    // Set camera for city examine view
    setTargetCameraPos(new THREE.Vector3(0, 0, 50));
    setTargetLookAt(new THREE.Vector3(0, 0, 0));
  };

  const handleCityHover = (cluster: CityCluster | null) => {
    // Update DOM directly for city hover info
    if (hoverInfoRef.current) {
      if (cluster) {
        // Sanitize data from Deezer API to prevent XSS
        const safeName = SecurityManager.sanitizeInput(cluster.city.name);
        const safeCountry = SecurityManager.sanitizeInput(cluster.city.country);
        const safeEmotion = SecurityManager.sanitizeInput(cluster.primaryEmotion);
        hoverInfoRef.current.innerHTML = `
          <div class="text-white font-bold">${safeName}</div>
          <div class="text-gray-400">${safeCountry}</div>
          <div class="text-purple-400">${cluster.songs.length} songs • ${safeEmotion}</div>
        `;
      } else {
        hoverInfoRef.current.innerHTML = `<div class="text-gray-500 italic">Hover over a city for info</div>`;
      }
    }
  };

  const handleCitySongClick = (song: CityChartSong) => {
    onCitySongSelect?.(song);
  };

  const handleCitySongHover = (song: CityChartSong | null) => {
    // Update DOM directly for city song hover info
    if (hoverInfoRef.current) {
      const isExamining = cityExamineMode;
      if (song) {
        const titleColor = isExamining ? 'text-black' : 'text-white';
        const artistColor = isExamining ? 'text-black/60' : 'text-gray-400';
        // Sanitize data from Deezer API to prevent XSS
        const safeTitle = SecurityManager.sanitizeInput(song.title);
        const safeArtist = SecurityManager.sanitizeInput(song.artist);
        hoverInfoRef.current.innerHTML = `
          <div style="cursor:pointer" onmouseenter="this.style.opacity='0.8'" onmouseleave="this.style.opacity='1'" >
            <div class="song-title ${titleColor} font-bold" style="display:inline-flex;align-items:center;gap:6px;transition:opacity 0.15s">${safeTitle}
              <svg style="color:${isExamining ? 'rgba(0,0,0,0.4)' : 'rgba(255,255,255,0.4)'}" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                <polyline points="15 3 21 3 21 9"></polyline>
                <line x1="10" y1="14" x2="21" y2="3"></line>
              </svg>
            </div>
            <div class="${artistColor}">${safeArtist}</div>
          </div>
        `;
      } else {
        // Keep last hovered song visible so user can click the text
      }
    }
  };

  const handleCloseSongDetail = () => {
    onSongSelect?.(null);
  };

  const resetCamera = useCallback(() => {
    if (viewMode === 'discover') {
      // Wider view for city galaxies
      setTargetCameraPos(new THREE.Vector3(0, 0, 150));
      setTargetLookAt(new THREE.Vector3(0, 0, 0));
    } else {
      setTargetCameraPos(new THREE.Vector3(0, 700, 1800));
      setTargetLookAt(new THREE.Vector3(0, 0, 0));
    }
  }, [viewMode]);

  const clearCameraTargets = useCallback(() => {
    setTargetCameraPos(null);
    setTargetLookAt(null);
    setZoomResetCounter(c => c + 1);
  }, []);

  // Effect to reset camera when resetTrigger changes
  useEffect(() => {
    if (resetTrigger && resetTrigger > 0) {
      resetCamera();
    }
  }, [resetTrigger, resetCamera]);

  // Effect to set camera for examine mode - zoom based on grid size
  useEffect(() => {
    if (examineMode) {
      // Calculate grid dimensions
      const songCount = examineMode.songs.length;
      const cols = Math.ceil(Math.sqrt(songCount));
      const rows = Math.ceil(songCount / cols);
      const spacing = 1.5;
      const gridWidth = cols * spacing;
      const gridHeight = rows * spacing;

      // Calculate camera distance to fit grid (fov = 60 degrees)
      const maxDimension = Math.max(gridWidth, gridHeight);
      const fov = 60 * (Math.PI / 180);
      const cameraZ = (maxDimension / 2) / Math.tan(fov / 2) * 1.3 + 10; // 1.3x + padding

      // Snap lookAt to center immediately for consistent animation
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0, 0);
        controlsRef.current.update();
      }

      if (examineMode.instant && cameraRef.current) {
        // From Detailed: the screen is already this color, so put the camera
        // straight in place and let the dots pop up (no fly-through).
        cameraRef.current.position.set(0, 0, Math.max(cameraZ, 25));
        cameraRef.current.lookAt(0, 0, 0);
        controlsRef.current?.update();
        setTargetCameraPos(null);
        setTargetLookAt(null);
        return;
      }
      setTargetCameraPos(new THREE.Vector3(0, 0, Math.max(cameraZ, 25)));
      setTargetLookAt(new THREE.Vector3(0, 0, 0));
    } else {
      // Clear targets after animation completes
      const timeout = setTimeout(() => {
        setTargetCameraPos(null);
        setTargetLookAt(null);
      }, 1500);
      return () => clearTimeout(timeout);
    }
  }, [examineMode]);

  // Effect to set camera for city examine mode
  useEffect(() => {
    if (cityExamineMode) {
      // Calculate grid dimensions for city songs
      const songCount = cityExamineMode.songs.length;
      const cols = Math.ceil(Math.sqrt(songCount));
      const rows = Math.ceil(songCount / cols);
      const spacing = 1.5;
      const gridWidth = cols * spacing;
      const gridHeight = rows * spacing;

      // Calculate camera distance to fit grid
      const maxDimension = Math.max(gridWidth, gridHeight);
      const fov = 60 * (Math.PI / 180);
      const cameraZ = (maxDimension / 2) / Math.tan(fov / 2) * 1.3 + 10;

      // Snap lookAt to center
      if (controlsRef.current) {
        controlsRef.current.target.set(0, 0, 0);
        controlsRef.current.update();
      }

      setTargetCameraPos(new THREE.Vector3(0, 0, Math.max(cameraZ, 25)));
      setTargetLookAt(new THREE.Vector3(0, 0, 0));
    }
  }, [cityExamineMode]);

  const backgroundColor = examineMode
    ? examineMode.color
    : cityExamineMode
      ? cityExamineMode.city.color
      : '#0a0a0f';

  const isExamining = examineMode || cityExamineMode;


  return (
    <div
      // From Detailed the screen is already this color, so no fade from dark.
      className={`w-full h-full relative ${examineMode?.instant ? '' : 'transition-colors duration-500 ease-out'}`}
      style={{ backgroundColor }}
    >
      <CanvasErrorBoundary>
        <Canvas
          camera={{ position: [0, 700, 1800], fov: 60 }}
          style={{ background: 'transparent', opacity: sceneReady ? 1 : 0, transition: 'opacity 0.3s ease-in' }}
        >
        <PerspectiveCamera ref={cameraRef} makeDefault position={[0, 700, 1800]} near={1} far={50000} />
        
        {/* Lighting setup */}
        <ambientLight intensity={0.2} />
        <directionalLight
          position={[10, 10, 5]}
          intensity={0.8}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
        />
        <pointLight position={[-10, -10, -5]} intensity={0.5} color="#ff00ff" />
        <pointLight position={[10, -10, 5]} intensity={0.5} color="#00ffff" />

        <SceneReadyNotifier onReady={() => { setSceneReady(true); onReady?.(); }} />

        {/* Background: Personal mode uses Gargantua shader (owns starfield + lensing);
            Discover mode uses the built-in starfield skybox. Examine: neither. */}
        {viewMode === 'personal' && !isExamining && (
          <GargantuaBackground transitionTRef={transitionTRef} reduced={reducedGargantua} />
        )}
        {viewMode === 'discover' && !isExamining && (
          <StarfieldSkybox visible={true} />
        )}

        {/* Camera animation */}
        <CameraAnimator
          targetPosition={targetCameraPos}
          targetLookAt={targetLookAt}
          controlsRef={controlsRef}
          onComplete={clearCameraTargets}
        />

        {/* Gargantua transition driver — lerps transitionTRef toward target. */}
        <TransitionDriver target={gargantua ? 1 : 0} transitionTRef={transitionTRef} />
        <CRTGateWatcher transitionTRef={transitionTRef} onChange={setCrtGated} />

        {/* Controls */}
        <OrbitControls
          ref={controlsRef}
          makeDefault
          target={[0, 0, 0]}
          enablePan={true}
          enableZoom={false}
          enableRotate={true}
          enableDamping={true}
          dampingFactor={viewMode === 'personal' && !gargantua && !isExamining ? 0.025 : 0.08}
          panSpeed={2.0}
          rotateSpeed={0.8}
          autoRotate={viewMode === 'personal' && !gargantua && !isExamining}
          autoRotateSpeed={0.18}
          mouseButtons={{
            LEFT: 0,
            RIGHT: 2,
          }}
        />

        {/* Linear zoom - constant speed scroll through the scene */}
        <LinearZoom controlsRef={controlsRef} wheelSpeed={viewMode === 'discover' ? 3 : 3} pinchSpeed={viewMode === 'discover' ? 3.5 : 4} maxIn={viewMode === 'discover' ? 180 : 8000} maxOut={viewMode === 'discover' ? 30 : 5000} resetKey={`${viewMode}-${resetTrigger}-${zoomResetCounter}`} disabled={!!targetCameraPos} />

        {/* Personal view - stays mounted to avoid re-running pre-sim on switch */}
        <group visible={viewMode === 'personal' && !examineMode}>
          <SongGalaxy
            songs={songs}
            onSongClick={handleSongClick}
            onSongHover={handleSongHover}
            selectedSongId={selectedSong?.id}
            highlightedEmotion={highlightedEmotion}
            showEmotionColors={showEmotionColors}
            onExamine={handleExamine}
            onTimeUpdate={handleTimeUpdate}
            gargantua={gargantua}
            transitionTRef={transitionTRef}
            wakeEnabled={viewMode === 'personal' && !examineMode}
          />
        </group>

        {/* Personal examine mode - grid of songs */}
        {examineMode && (
          <ExamineGrid
            songs={examineMode.songs}
            onSongClick={handleSongClick}
            onSongHover={handleSongHover}
            selectedSongId={selectedSong?.id}
            appear={!!examineMode.instant}
            visitedSongIds={visitedSongIds}
          />
        )}

        {/* Discover view - City Galaxies */}
        <FadeGroup visible={viewMode === 'discover' && !cityExamineMode} fadeOutSpeed={0.25}>
          <CityGalaxies
            clusters={cityCharts}
            onCityClick={handleCityClick}
            onCityHover={handleCityHover}
            onSongClick={handleCitySongClick}
            onSongHover={handleCitySongHover}
            selectedSongId={selectedCitySong?.id}
          />
        </FadeGroup>

        {/* City examine mode - grid of city songs */}
        {cityExamineMode && (
          <ExamineGrid
            songs={cityExamineMode.songs.map(cityChartSongToSong)}
            onSongClick={(song: Song) => {
              // Find the original CityChartSong by id
              const citySong = cityExamineMode.songs.find(s => s.id === song.id);
              if (citySong) handleCitySongClick(citySong);
            }}
            onSongHover={(song: Song | null) => {
              if (song) {
                const citySong = cityExamineMode.songs.find(s => s.id === song.id);
                handleCitySongHover(citySong ?? null);
              } else {
                handleCitySongHover(null);
              }
            }}
            selectedSongId={selectedCitySong?.id}
          />
        )}

        {/* CRT post-processing — only affects the 3D Canvas, not HTML overlays */}
        {/* Off in Detailed: its opaque frame flashed black when a color opened. */}
        {!isExamining && !crtGated && viewMode !== 'detailed' && <CRTPostProcessing />}
        </Canvas>
      </CanvasErrorBoundary>

      {/* Emotion Sidebar - personal mode only */}
      {viewMode === 'personal' && (
        <EmotionSidebar
          songs={songs}
          highlightedEmotion={highlightedEmotion ?? null}
          onHighlightEmotion={onHighlightEmotion ?? (() => {})}
          onExamine={handleExamine}
          isExamining={!!examineMode}
          showEmotionColors={showEmotionColors ?? false}
          onToggleEmotionColors={onToggleEmotionColors ?? (() => {})}
          onOpenDetailed={onOpenDetailed}
        />
      )}


      {/* Galaxy tuning controls - personal mode only */}

      {/* Hover info */}
      <div className="absolute bottom-4 left-4 z-10">
        <div
          ref={hoverInfoRef}
          className="font-mono text-sm text-left min-h-[48px] cursor-pointer"
          onClick={() => {
            if (hoveredSongRef.current) {
              onSongSelect?.(hoveredSongRef.current);
            }
          }}
        >
        </div>
      </div>

      {/* Song Detail Panel - for personal view */}
      <SongDetailPanel
        song={selectedSong ?? null}
        onClose={handleCloseSongDetail}
        examineMode={!!examineMode}
      />

      {/* Song Detail Panel - for city view (convert CityChartSong to Song) */}
      {selectedCitySong && (
        <SongDetailPanel
          song={{
            id: selectedCitySong.id,
            title: selectedCitySong.title,
            artist: selectedCitySong.artist,
            album: selectedCitySong.album,
            energy: selectedCitySong.energy,
            primaryEmotion: selectedCitySong.primaryEmotion,
            emotionScores: selectedCitySong.emotionScores,
            previewUrl: selectedCitySong.previewUrl,
            duration: selectedCitySong.duration,
            genre: selectedCitySong.genre,
            year: selectedCitySong.year,
          }}
          onClose={() => onCitySongSelect?.(null)}
          examineMode={!!cityExamineMode}
        />
      )}

    </div>
  );
};

export default MoodAtlasScene;
