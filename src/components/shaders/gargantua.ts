// Gargantua shader: lensed starfield + tilted accretion disk (with over-and-under
// effect) + photon ring + Doppler/gravitational redshift.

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
  uniform float uLensingStrength;
  uniform float uDiskEmergence;
  uniform float uPhotonIntensity;
  uniform float uTime;
  uniform vec2 uResolution;
  uniform bool uReduced;

  const vec3 BH_CENTER = vec3(0.0);
  const float R_S = 80.0;
  const float CRIT_B = 2.598 * R_S;           // photon capture radius

  // Accretion disk: thin annular plane tilted ~15° off horizontal.
  // Outer radius stays well inside the innermost emotion ring (~625 world units).
  const float DISK_INNER = 3.0 * R_S;         // ISCO for Schwarzschild
  const float DISK_OUTER = 520.0;
  const float DISK_TILT = 0.2618;              // 15°

  varying vec2 vUv;

  // --- Hash / value noise helpers -------------------------------------------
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

  // Disk normal: start from world-up, tilt around X axis by DISK_TILT.
  vec3 diskNormal() {
    float c = cos(DISK_TILT), s = sin(DISK_TILT);
    return normalize(vec3(0.0, c, s));
  }

  // Ray-plane intersection at disk plane (plane passes through origin).
  // Returns the t-value along the ray, or -1 if no hit ahead.
  float intersectDisk(vec3 origin, vec3 dir, vec3 normal) {
    float denom = dot(normal, dir);
    if (abs(denom) < 1e-4) return -1.0;
    float t = dot(-origin, normal) / denom;
    return t > 0.0 ? t : -1.0;
  }

  // Color the disk at a world-space hit point.
  // alpha=0 outside the annular region; otherwise RGB * alpha.
  vec4 sampleDisk(vec3 hit, vec3 normal) {
    // Build 2D plane coords (u, v) for the disk.
    vec3 u = normalize(cross(normal, vec3(0.0, 0.0, 1.0)));
    vec3 v = normalize(cross(normal, u));
    vec2 p = vec2(dot(hit, u), dot(hit, v));
    float r = length(p);
    // Disk emerges radially as uDiskEmergence rises: inner edge stays fixed,
    // outer edge grows from DISK_INNER+5 → DISK_OUTER.
    float emergeOuter = mix(DISK_INNER + 5.0, DISK_OUTER, uDiskEmergence);
    if (r < DISK_INNER || r > emergeOuter) return vec4(0.0);

    float theta = atan(p.y, p.x);
    float flow = uTime * 0.35;
    // Two layers of flow noise for wispy texture.
    float noise = fbm(vec2(r * 0.03, theta * 3.2 - flow));
    noise *= 0.8 + 0.2 * fbm(vec2(r * 0.008 + flow * 0.4, theta * 7.0));

    // Radial temperature: hot white inside → warm amber outside.
    float radialT = smoothstep(DISK_OUTER, DISK_INNER, r);
    vec3 hot = vec3(1.0, 0.96, 0.85);
    vec3 warm = vec3(1.0, 0.52, 0.22);
    vec3 base = mix(warm, hot, radialT);

    // Doppler shift approximation: approaching side brightens + tints blue,
    // receding side dims + tints red.
    vec3 orbital = normalize(cross(normal, hit));
    vec3 viewDir = normalize(uCameraPos - hit);
    float approaching = dot(orbital, viewDir);
    float doppler = 1.0 + 0.45 * approaching;
    vec3 dopplerTint = mix(
      vec3(1.0, 0.72, 0.55),
      vec3(0.78, 0.95, 1.25),
      0.5 + 0.5 * approaching
    );

    float brightness = (0.40 + 0.60 * noise) * doppler;
    brightness *= mix(0.6, 2.6, radialT);      // inner edge glows hotter

    // Soft inner/outer mask fades.
    float alpha =
      smoothstep(DISK_OUTER, DISK_OUTER - 30.0, r) *
      smoothstep(DISK_INNER - 20.0, DISK_INNER, r);

    return vec4(base * dopplerTint * brightness, alpha);
  }

  // Lensed starfield sampling.
  vec3 lensStarfield(vec3 rayDir, vec3 toBH) {
    float along = dot(toBH, rayDir);
    if (along < 0.0) return textureCube(uStarfield, rayDir).rgb;
    vec3 perp = toBH - rayDir * along;
    float b = length(perp);
    if (b < CRIT_B) return vec3(0.0);
    vec3 perpDir = normalize(perp);
    float weak = 2.0 * R_S / b;
    float strong = 4.0 * R_S / b;
    float factor = smoothstep(CRIT_B, CRIT_B * 4.0, b);
    float alpha = mix(strong, weak, factor) * uLensingStrength;
    vec3 lensed = normalize(rayDir - perpDir * alpha);
    return textureCube(uStarfield, lensed).rgb;
  }

  // Photon ring: gaussian bump at b ≈ CRIT_B.
  float photonRing(vec3 rayDir, vec3 toBH) {
    float along = dot(toBH, rayDir);
    if (along < 0.0) return 0.0;
    vec3 perp = toBH - rayDir * along;
    float b = length(perp);
    float delta = (b - CRIT_B) / (R_S * 0.07);
    return exp(-delta * delta) * uPhotonIntensity;
  }

  void main() {
    vec3 ray = cameraRay(vUv);
    vec3 toBH = BH_CENTER - uCameraPos;

    // Layer 1: lensed starfield.
    vec3 stars = lensStarfield(ray, toBH);

    // Layer 2: accretion disk.
    vec3 disk = vec3(0.0);
    float diskAlpha = 0.0;
    vec3 n = diskNormal();

    // Direct ray-plane intersection (front face).
    float t1 = intersectDisk(uCameraPos, ray, n);
    if (t1 > 0.0) {
      vec3 hit = uCameraPos + ray * t1;
      vec4 s = sampleDisk(hit, n);
      disk += s.rgb * s.a;
      diskAlpha = max(diskAlpha, s.a);
    }

    // Second intersection along a bent ray: approximate the geodesic by nudging
    // toward BH to emulate the far-side disk crossing (the "ring over + under").
    if (!uReduced) {
      float along = dot(toBH, ray);
      vec3 perp = toBH - ray * along;
      float b = length(perp);
      if (along > 0.0 && b > CRIT_B && b < DISK_OUTER * 1.8) {
        vec3 perpDir = normalize(perp);
        float bendAmount = (2.2 * R_S / b) * uLensingStrength;
        vec3 bent = normalize(ray + perpDir * bendAmount * 1.4);
        float t2 = intersectDisk(uCameraPos, bent, n);
        if (t2 > 0.0 && (t1 < 0.0 || t2 > t1 + 20.0)) {
          vec3 hit2 = uCameraPos + bent * t2;
          vec4 s2 = sampleDisk(hit2, n);
          disk += s2.rgb * s2.a * 0.85;
          diskAlpha = max(diskAlpha, s2.a * 0.85);
        }
      }
    }

    disk *= uDiskEmergence;

    // Layer 3: photon ring.
    float ring = uReduced ? 0.0 : photonRing(ray, toBH);
    vec3 ringColor = vec3(1.0, 0.97, 0.9) * ring * 3.0;

    // Composite.
    vec3 color = stars * (1.0 - clamp(diskAlpha * uDiskEmergence, 0.0, 1.0));
    color += disk;
    color += ringColor;

    // Cheap single-pass bloom / tonemap adapted from the reference Shadertoy.
    // Gated by uTransitionT so galaxy mode stays visually unchanged.
    float tonemapMix = uTransitionT;
    if (tonemapMix > 0.001) {
      vec3 toned = color * 1.8;
      toned = pow(toned, vec3(1.5));
      toned = toned / (1.0 + toned);
      toned = pow(toned, vec3(1.0 / 1.5));

      // Gentle S-curve.
      toned = mix(toned, toned * toned * (3.0 - 2.0 * toned), vec3(1.0));
      toned = pow(toned, vec3(1.3, 1.20, 1.0));
      toned = clamp(toned * 1.01, 0.0, 1.0);
      toned = pow(toned, vec3(0.7 / 2.2));

      color = mix(color, toned, tonemapMix);
    }

    gl_FragColor = vec4(color, 1.0);
  }
`;
