import React, { useMemo, useRef, useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { gargantuaVertexShader, gargantuaFragmentShader } from './shaders/gargantua';

// Cubic smoothstep on [a,b] → [0,1].
function smoothstep01(x: number, a: number, b: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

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
  const [shaderBroken, setShaderBroken] = useState(false);

  // Load the cubemap once on mount.
  useEffect(() => {
    const loader = new THREE.CubeTextureLoader();
    loader.setPath(`${import.meta.env.BASE_URL}starfield/`);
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
    uCameraPos: { value: new THREE.Vector3() },
    uTransitionT: { value: 0 },
    uLensingStrength: { value: 0 },
    uDiskEmergence: { value: 0 },
    uPhotonIntensity: { value: 0 },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(size.width, size.height) },
    uReduced: { value: reduced },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  useEffect(() => {
    if (!matRef.current) return;
    matRef.current.uniforms.uReduced.value = reduced;
  }, [reduced]);

  // After first frame, check the shader program diagnostics. If the shader
  // failed to compile/link on this device, fall back to a plain black sphere
  // so the app stays usable.
  useEffect(() => {
    if (!matRef.current) return;
    let rafId: number;
    const check = () => {
      const prog = (matRef.current as unknown as { program?: { diagnostics?: { runnable?: boolean } } } | null)?.program;
      if (prog?.diagnostics && prog.diagnostics.runnable === false) {
        console.error('[Gargantua] shader program failed to compile');
        setShaderBroken(true);
      }
    };
    rafId = requestAnimationFrame(check);
    return () => cancelAnimationFrame(rafId);
  }, []);

  useFrame((_, delta) => {
    if (!matRef.current) return;
    const u = matRef.current.uniforms;
    u.uTime.value += delta;

    const t = transitionTRef.current;
    u.uTransitionT.value = t;

    // Choreographed emergence — each layer has its own easing window.
    u.uLensingStrength.value = smoothstep01(t, 0.0, 0.85);
    u.uDiskEmergence.value = smoothstep01(t, 0.28, 0.85);

    // Photon ring ignites with a brightness overshoot: peaks ~1.8x near t=0.89,
    // settles back to 1.0x by t=1.0.
    const ringPhase = smoothstep01(t, 0.78, 1.0);
    const overshoot = 1.0 + 0.8 * ringPhase * (1.0 - ringPhase) * 4.0;
    u.uPhotonIntensity.value = ringPhase * overshoot;

    u.uInverseView.value.copy(camera.matrixWorld);
    u.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    u.uCameraPos.value.copy(camera.position);
    u.uResolution.value.set(size.width, size.height);
  });

  if (shaderBroken) {
    // Minimal fallback so the scene still has a visible centerpiece if the
    // shader program fails at runtime on an unsupported GPU.
    return (
      <mesh position={[0, 0, 0]}>
        <sphereGeometry args={[80, 32, 32]} />
        <meshBasicMaterial color="black" />
      </mesh>
    );
  }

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
