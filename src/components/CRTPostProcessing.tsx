import { useEffect, useRef } from 'react';
import { useThree, useFrame } from '@react-three/fiber';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import * as THREE from 'three';

// Adapted from crt-easymode (libretro) + AaronWizard/CRTScreenShader
// Static phosphor mask + static scanlines + curvature + vignette
// No moving/animated lines
const CRTShader = {
  uniforms: {
    tDiffuse: { value: null },
    resolution: { value: new THREE.Vector2(1, 1) },
    // Phosphor shadow mask
    maskStrength: { value: 0.12 },
    maskDotWidth: { value: 1.0 },
    // Scanlines (static)
    scanlineStrength: { value: 0.18 },
    scanlineBrightMin: { value: 0.50 },
    scanlineBrightMax: { value: 0.75 },
    scanlineBeamMin: { value: 1.5 },
    scanlineBeamMax: { value: 2.5 },
    // Screen shape
    curvature: { value: 0.02 },
    vignetteIntensity: { value: 0.25 },
    // Color
    gammaInput: { value: 2.0 },
    gammaOutput: { value: 1.8 },
    brightBoost: { value: 1.15 },
    // Glow / bloom
    glowStrength: { value: 0.08 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 resolution;
    uniform float maskStrength;
    uniform float maskDotWidth;
    uniform float scanlineStrength;
    uniform float scanlineBrightMin;
    uniform float scanlineBrightMax;
    uniform float scanlineBeamMin;
    uniform float scanlineBeamMax;
    uniform float curvature;
    uniform float vignetteIntensity;
    uniform float gammaInput;
    uniform float gammaOutput;
    uniform float brightBoost;
    uniform float glowStrength;
    varying vec2 vUv;

    #define PI 3.141592653589

    vec2 curveUV(vec2 uv) {
      vec2 centered = uv * 2.0 - 1.0;
      vec2 offset = centered.yx * centered.yx * curvature;
      centered += centered * offset;
      return centered * 0.5 + 0.5;
    }

    void main() {
      vec2 curvedUV = curveUV(vUv);

      if (curvedUV.x < 0.0 || curvedUV.x > 1.0 || curvedUV.y < 0.0 || curvedUV.y > 1.0) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
      }

      vec3 col = texture2D(tDiffuse, curvedUV).rgb;

      // Subtle glow
      vec3 glow = vec3(0.0);
      float glowSize = 0.0015;
      for (float i = -1.0; i <= 1.0; i += 1.0) {
        for (float j = -1.0; j <= 1.0; j += 1.0) {
          glow += texture2D(tDiffuse, curvedUV + vec2(i, j) * glowSize).rgb;
        }
      }
      glow /= 9.0;
      col = mix(col, glow, glowStrength);

      // Gamma input
      col = pow(col, vec3(gammaInput));

      // Static scanlines
      float luma = dot(vec3(0.2126, 0.7152, 0.0722), col);
      float bright = (max(col.r, max(col.g, col.b)) + luma) * 0.5;
      float scanBright = clamp(bright, scanlineBrightMin, scanlineBrightMax);
      float scanBeam = clamp(bright * scanlineBeamMax, scanlineBeamMin, scanlineBeamMax);
      float scanY = curvedUV.y * resolution.y;
      float scanWeight = 1.0 - pow(cos(scanY * PI) * 0.5 + 0.5, scanBeam) * scanlineStrength;
      col *= scanWeight;
      col = mix(col, col / max(scanWeight, 0.001), scanBright * 0.5);

      // Phosphor shadow mask
      float mask = 1.0 - maskStrength;
      vec2 fragCoord = curvedUV * resolution;
      float modFac = floor(mod(fragCoord.x / maskDotWidth, 3.0));
      vec3 maskWeight;
      if (modFac < 0.5) {
        maskWeight = vec3(1.0, mask, mask);
      } else if (modFac < 1.5) {
        maskWeight = vec3(mask, 1.0, mask);
      } else {
        maskWeight = vec3(mask, mask, 1.0);
      }
      col *= maskWeight;

      // Gamma output
      col = pow(col, vec3(1.0 / gammaOutput));
      col *= brightBoost;

      // Vignette
      vec2 vigUV = curvedUV * (1.0 - curvedUV.yx);
      float vig = vigUV.x * vigUV.y * 15.0;
      vig = pow(vig, vignetteIntensity);
      col *= vig;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

const CRTPostProcessing: React.FC = () => {
  const { gl, scene, camera, size } = useThree();
  const composerRef = useRef<EffectComposer | null>(null);
  const shaderPassRef = useRef<ShaderPass | null>(null);

  useEffect(() => {
    const composer = new EffectComposer(gl);
    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    const crtPass = new ShaderPass(CRTShader);
    crtPass.uniforms.resolution.value.set(size.width, size.height);
    composer.addPass(crtPass);

    composerRef.current = composer;
    shaderPassRef.current = crtPass;

    return () => {
      composer.dispose();
    };
  }, [gl, scene, camera]);

  useEffect(() => {
    if (composerRef.current) {
      composerRef.current.setSize(size.width, size.height);
    }
    if (shaderPassRef.current) {
      shaderPassRef.current.uniforms.resolution.value.set(size.width, size.height);
    }
  }, [size]);

  // Priority >= 1 tells R3F to disable its default render,
  // so the EffectComposer is the sole renderer
  useFrame(() => {
    if (composerRef.current) {
      composerRef.current.render();
    }
  }, 1);

  return null;
};

export default CRTPostProcessing;
