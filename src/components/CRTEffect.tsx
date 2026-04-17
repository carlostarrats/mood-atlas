import { forwardRef, useMemo } from 'react';
import { Uniform } from 'three';
import { BlendFunction, Effect } from 'postprocessing';

const fragmentShader = /* glsl */ `
uniform float time;
uniform float scanlineIntensity;
uniform float scanlineCount;
uniform float vignetteIntensity;
uniform float curvature;
uniform float chromaticAberration;
uniform float noiseIntensity;
uniform float flickerIntensity;
uniform float glowStrength;

// Barrel distortion for CRT screen curvature
vec2 curveUV(vec2 uv) {
  vec2 centered = uv * 2.0 - 1.0;
  vec2 offset = centered.yx * centered.yx * curvature;
  centered += centered * offset;
  return centered * 0.5 + 0.5;
}

// Simple pseudo-random
float rand(vec2 co) {
  return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  // Apply barrel distortion
  vec2 curvedUV = curveUV(uv);

  // Black out pixels outside curved screen area
  if (curvedUV.x < 0.0 || curvedUV.x > 1.0 || curvedUV.y < 0.0 || curvedUV.y > 1.0) {
    outputColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Chromatic aberration - offset R and B channels
  float aberration = chromaticAberration * 0.003;
  vec4 rSample = texture(inputBuffer, vec2(curvedUV.x + aberration, curvedUV.y));
  vec4 gSample = texture(inputBuffer, curvedUV);
  vec4 bSample = texture(inputBuffer, vec2(curvedUV.x - aberration, curvedUV.y));
  vec3 color = vec3(rSample.r, gSample.g, bSample.b);

  // Phosphor glow - subtle bloom-like effect
  vec3 glow = vec3(0.0);
  float glowSize = 0.002;
  for (float i = -2.0; i <= 2.0; i += 1.0) {
    for (float j = -2.0; j <= 2.0; j += 1.0) {
      vec2 off = vec2(i, j) * glowSize;
      glow += texture(inputBuffer, curvedUV + off).rgb;
    }
  }
  glow /= 25.0;
  color = mix(color, glow, glowStrength);

  // Scanlines
  float scanline = sin(curvedUV.y * scanlineCount * 3.14159) * 0.5 + 0.5;
  scanline = pow(scanline, 1.5);
  color *= 1.0 - scanlineIntensity * (1.0 - scanline);

  // Subtle horizontal line flicker
  float lineFlicker = sin(curvedUV.y * 300.0 + time * 50.0) * 0.02;
  color += lineFlicker;

  // Screen flicker (whole screen brightness variation)
  float flicker = 1.0 - flickerIntensity * (0.5 + 0.5 * sin(time * 8.0 + sin(time * 3.0)));
  color *= flicker;

  // Noise / static
  float noise = rand(curvedUV + fract(time)) * noiseIntensity;
  color += noise * 0.5 - noiseIntensity * 0.25;

  // Vignette
  vec2 vigUV = curvedUV * (1.0 - curvedUV.yx);
  float vig = vigUV.x * vigUV.y * 15.0;
  vig = pow(vig, vignetteIntensity);
  color *= vig;

  // Slight green tint for that old-monitor feel
  color *= vec3(0.95, 1.0, 0.95);

  outputColor = vec4(color, inputColor.a);
}
`;

class CRTEffectImpl extends Effect {
  constructor({
    scanlineIntensity = 0.15,
    scanlineCount = 400.0,
    vignetteIntensity = 0.3,
    curvature = 0.03,
    chromaticAberration = 0.5,
    noiseIntensity = 0.04,
    flickerIntensity = 0.02,
    glowStrength = 0.15,
  } = {}) {
    super('CRTEffect', fragmentShader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['time', new Uniform(0)],
        ['scanlineIntensity', new Uniform(scanlineIntensity)],
        ['scanlineCount', new Uniform(scanlineCount)],
        ['vignetteIntensity', new Uniform(vignetteIntensity)],
        ['curvature', new Uniform(curvature)],
        ['chromaticAberration', new Uniform(chromaticAberration)],
        ['noiseIntensity', new Uniform(noiseIntensity)],
        ['flickerIntensity', new Uniform(flickerIntensity)],
        ['glowStrength', new Uniform(glowStrength)],
      ]),
    });
  }

  update(_renderer: any, _inputBuffer: any, deltaTime: number) {
    const timeUniform = this.uniforms.get('time');
    if (timeUniform) {
      timeUniform.value += deltaTime;
    }
  }
}

interface CRTProps {
  scanlineIntensity?: number;
  scanlineCount?: number;
  vignetteIntensity?: number;
  curvature?: number;
  chromaticAberration?: number;
  noiseIntensity?: number;
  flickerIntensity?: number;
  glowStrength?: number;
}

const CRTEffect = forwardRef<CRTEffectImpl, CRTProps>((props, ref) => {
  const effect = useMemo(() => new CRTEffectImpl(props), []);
  return <primitive ref={ref} object={effect} dispose={null} />;
});

CRTEffect.displayName = 'CRTEffect';

export default CRTEffect;
