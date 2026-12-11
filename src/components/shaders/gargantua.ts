// Gargantua shader: lensed starfield + volumetric tilted accretion disk +
// bright photon ring + Doppler / gravitational redshift + tonemap.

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
  const float CRIT_B = 2.598 * R_S;

  const float DISK_INNER = 3.0 * R_S;
  const float DISK_OUTER = 520.0;
  const float DISK_TILT = 0.2618;           // 15°
  const float DISK_THICK = 40.0;            // half-thickness in world units

  varying vec2 vUv;

  // --- Hash / value noise ----------------------------------------------------
  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }
  float hash31(vec3 p) {
    p = fract(p * vec3(443.897, 441.423, 437.195));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z);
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
      p *= 2.03; amp *= 0.5;
    }
    return v;
  }

  vec3 cameraRay(vec2 uv) {
    vec4 clip = vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec4 eye = uInverseProjection * clip;
    eye = vec4(eye.xy, -1.0, 0.0);
    return normalize((uInverseView * eye).xyz);
  }

  vec3 diskNormal() {
    float c = cos(DISK_TILT), s = sin(DISK_TILT);
    return normalize(vec3(0.0, c, s));
  }

  // Volumetric disk sampling: march through a thin slab around the disk plane
  // and accumulate emission with Beer-Lambert absorption.
  vec4 sampleDiskVolumetric(vec3 rayOrigin, vec3 rayDir, vec3 normal) {
    float denom = dot(normal, rayDir);
    if (abs(denom) < 1e-4) return vec4(0.0);

    float t0 = dot(-rayOrigin, normal) / denom;
    if (t0 < 0.0) return vec4(0.0);

    float span = DISK_THICK / max(abs(denom), 0.02);
    float tStart = max(t0 - span, 0.0);
    float tEnd   = t0 + span;

    vec3 u = normalize(cross(normal, vec3(0.0, 0.0, 1.0)));
    vec3 v = normalize(cross(normal, u));

    int steps = uReduced ? 6 : 14;
    float stepT = (tEnd - tStart) / float(steps);
    float jitter = hash21(gl_FragCoord.xy * 0.9) * 0.5;

    vec3 accum = vec3(0.0);
    float alpha = 0.0;
    float flow = uTime * 0.25;

    for (int i = 0; i < 20; i++) {
      if (i >= steps) break;
      float t = tStart + (float(i) + jitter) * stepT;
      vec3 P = rayOrigin + rayDir * t;

      vec2 p2 = vec2(dot(P, u), dot(P, v));
      float r = length(p2);
      if (r < DISK_INNER - 25.0 || r > DISK_OUTER) continue;

      float h = dot(P, normal);
      float vertical = exp(-h * h / (DISK_THICK * DISK_THICK * 0.35));

      float innerFade = smoothstep(DISK_INNER - 25.0, DISK_INNER + 240.0, r);
      float outerFade = smoothstep(DISK_OUTER, DISK_OUTER - 140.0, r);
      float radialMask = innerFade * outerFade;

      float theta = atan(p2.y, p2.x);
      float nA = fbm(vec2(r * 0.018, theta * 2.5 - flow * 3.5));
      float nB = fbm(vec2(r * 0.045 + flow, theta * 8.0 - flow * 2.0));
      float warp = hash31(vec3(r * 0.012, theta * 1.7, flow * 0.5));
      float n = nA * 0.7 + nB * 0.3 + warp * 0.08;
      n = pow(clamp(n, 0.0, 1.0), 1.4);

      float radialT = smoothstep(DISK_OUTER, DISK_INNER, r);
      float t2 = radialT * radialT;
      vec3 coolOuter = vec3(0.55, 0.22, 0.06);
      vec3 warmMid   = vec3(1.00, 0.52, 0.18);
      vec3 hotInner  = vec3(1.00, 0.96, 0.88);
      vec3 base = mix(coolOuter, warmMid, smoothstep(0.0, 0.55, radialT));
      base = mix(base, hotInner, smoothstep(0.55, 1.0, radialT));

      vec3 orbital = normalize(cross(normal, P));
      vec3 viewDir = normalize(uCameraPos - P);
      float approaching = dot(orbital, viewDir);
      float doppler = 1.0 + 0.55 * approaching;
      vec3 tint = mix(
        vec3(1.0, 0.62, 0.40),
        vec3(0.72, 0.92, 1.30),
        0.5 + 0.5 * approaching
      );

      float density = vertical * radialMask * mix(0.25, 1.0, n);
      float emitStrength = mix(0.55, 4.5, t2) * doppler;
      vec3 emission = base * tint * emitStrength;

      float dAlpha = density * stepT * 0.012;
      accum += emission * density * stepT * 0.014 * (1.0 - alpha);
      alpha += dAlpha * (1.0 - alpha);

      if (alpha > 0.985) break;
    }

    return vec4(accum, alpha);
  }

  vec3 lensStarfield(vec3 rayDir, vec3 toBH) {
    float along = dot(toBH, rayDir);
    if (along < 0.0) return textureCube(uStarfield, rayDir).rgb;
    vec3 perp = toBH - rayDir * along;
    float b = length(perp);
    // Feathered shadow: stars dim gradually into the hole instead of a hard cut.
    float shadow = smoothstep(CRIT_B * 0.75, CRIT_B * 1.6, b);
    if (shadow <= 0.0) return vec3(0.0);
    vec3 perpDir = normalize(perp);
    float weak = 2.0 * R_S / b;
    float strong = 4.0 * R_S / b;
    float factor = smoothstep(CRIT_B, CRIT_B * 4.0, b);
    float alpha = mix(strong, weak, factor) * uLensingStrength;
    vec3 lensed = normalize(rayDir - perpDir * alpha);
    return textureCube(uStarfield, lensed).rgb * shadow;
  }

  float photonRing(vec3 rayDir, vec3 toBH) {
    float along = dot(toBH, rayDir);
    if (along < 0.0) return 0.0;
    vec3 perp = toBH - rayDir * along;
    float b = length(perp);
    // Soft core plus a wide halo so the ring always reads as glow, never a line.
    float dCore = (b - CRIT_B * 1.12) / (R_S * 0.45);
    float dHalo = (b - CRIT_B * 1.1) / (R_S * 1.1);
    float core = exp(-dCore * dCore) * 0.38;
    float halo = exp(-dHalo * dHalo) * 0.35;
    float inside = smoothstep(CRIT_B * 0.8, CRIT_B * 1.05, b);
    return (core + halo * inside) * uPhotonIntensity;
  }

  void main() {
    vec3 color_haze = vec3(0.0);
    vec3 ray = cameraRay(vUv);
    vec3 toBH = BH_CENTER - uCameraPos;

    vec3 stars = lensStarfield(ray, toBH);

    // Volumetric accretion disk — primary pass.
    vec3 n = diskNormal();
    vec4 disk = sampleDiskVolumetric(uCameraPos, ray, n);

    // Secondary "bent ray" pass produces the far-side disk arc (over-and-under
    // effect). Clamp tightly to the range of impact parameters where the cheap
    // bent-ray geometry is stable — outside that window the arcs terminate
    // abruptly. Smooth-fade the contribution at both ends of that window to
    // avoid the hard cutoff artifacts at left/right tangent angles.
    if (!uReduced) {
      float along = dot(toBH, ray);
      vec3 perp = toBH - ray * along;
      float b = length(perp);
      if (along > 0.0 && b > CRIT_B * 1.05 && b < DISK_OUTER * 1.3) {
        vec3 perpDir = normalize(perp);
        float bendAmount = (1.8 * R_S / b) * uLensingStrength;
        vec3 bent = normalize(ray + perpDir * bendAmount);
        vec4 d2 = sampleDiskVolumetric(uCameraPos, bent, n);

        // Feather both ends of the safe window so the arc fades instead of
        // clipping. Also fade by the vertical angle so we don't double-up on
        // the primary pass at the disk's horizontal edge.
        float edgeSoft =
          smoothstep(CRIT_B * 1.05, CRIT_B * 1.5, b) *
          smoothstep(DISK_OUTER * 1.3, DISK_OUTER * 0.95, b);
        // Perpendicularity to disk plane: fade where ray is too coplanar.
        float perpFade = smoothstep(0.08, 0.25, abs(dot(ray, n)));
        float k = 0.85 * edgeSoft * perpFade;

        float inv = 1.0 - disk.a;
        disk.rgb += d2.rgb * inv * k;
        disk.a   += d2.a   * inv * k;
      }
    }

    disk.rgb *= uDiskEmergence;
    disk.a   *= uDiskEmergence;

    // Dim the disk smoothly as rays approach the shadow so the hole's edge is
    // a gradient from every viewing angle (face-on included), never a cutout.
    {
      float along = dot(toBH, ray);
      vec3 perp = toBH - ray * max(along, 0.0);
      float b = length(perp);
      float edge = smoothstep(CRIT_B * 0.75, CRIT_B * 2.1, b);
      edge = edge * edge * (3.0 - 2.0 * edge);
      disk.rgb *= edge;
      disk.a   *= mix(0.6, 1.0, edge);
    }

    float ring = photonRing(ray, toBH);
    vec3 ringColor = vec3(1.0, 0.86, 0.68) * ring * 1.6;

    // Ambient haze around the hole: a wide, warm falloff that blurs the
    // silhouette from every viewing angle.
    {
      float along = dot(toBH, ray);
      vec3 perp = toBH - ray * max(along, 0.0);
      float b = length(perp);
      float haze = exp(-pow(max(b - CRIT_B * 0.9, 0.0) / (R_S * 3.2), 1.6));
      haze *= smoothstep(CRIT_B * 0.95, CRIT_B * 1.6, b);
      color_haze = vec3(0.55, 0.36, 0.22) * haze * 0.22 * uDiskEmergence;
    }

    vec3 color = stars * (1.0 - clamp(disk.a, 0.0, 1.0));
    color += disk.rgb;
    color += ringColor;
    color += color_haze;

    float tonemapMix = uTransitionT;
    if (tonemapMix > 0.001) {
      vec3 toned = color * 1.8;
      toned = pow(toned, vec3(1.5));
      toned = toned / (1.0 + toned);
      toned = pow(toned, vec3(1.0 / 1.5));
      toned = mix(toned, toned * toned * (3.0 - 2.0 * toned), vec3(1.0));
      toned = pow(toned, vec3(1.3, 1.2, 1.0));
      toned = clamp(toned * 1.02, 0.0, 1.0);
      toned = pow(toned, vec3(0.7 / 2.2));
      color = mix(color, toned, tonemapMix);
    }

    gl_FragColor = vec4(color, 1.0);
  }
`;
