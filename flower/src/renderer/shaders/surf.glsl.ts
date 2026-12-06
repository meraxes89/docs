/** Pass 1 (crisp depth cores) + Pass 2 (plush velvet fill / halo) programs (v3). */

import { SWAY_GLSL_CHUNK } from './sway.glsl.ts';

// Shared vertex stage: evalSway + two-scale point sizing (Fix 3):
// soft fill splats land in [2.8, 5.0] * uDpr device px (soft gaussian, no hard
// disc edge), crisp grain in [1.2, 2.4] * uDpr — never a giant hard disc.
const SURF_VS = `#version 300 es
${SWAY_GLSL_CHUNK}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
layout(location = 2) in vec4 aSway;
layout(location = 3) in vec4 aSplat;
layout(location = 4) in vec4 aNormal;
uniform mat4 uVP;
uniform float uTime;
uniform float uPointScale;
uniform float uCamDist;
uniform float uDpr;
uniform vec2 uPointer;
out vec4 vColor;
out float vRim;
out float vSoft;
void main() {
  vec3 p = evalSway(aPos, aSway, uTime, uPointer);
  vec4 cp = uVP * vec4(p, 1.0);
  gl_Position = cp;
  float psz = aSplat.x * uPointScale / max(cp.w, 0.15);
  vSoft = aSplat.y;
  if (vSoft > 0.5) {
    gl_PointSize = clamp(psz, 2.8 * uDpr, 5.0 * uDpr);
  } else {
    gl_PointSize = clamp(psz, 1.2 * uDpr, 2.4 * uDpr);
  }
  float fadeR = uCamDist * 0.45;
  float fade = clamp((uCamDist + fadeR - cp.w) * (1.2 / max(fadeR, 0.001)), 0.35, 1.0);
  float twinkle = 0.88 + 0.12 * sin(uTime * (1.1 + aSplat.z * 2.2) + aSplat.z * 41.0);
  vColor = vec4(aColor.rgb * fade * twinkle, aColor.a);
  vRim = aNormal.w;
}
`;

// Pass 1: crisp 1.3-2.2px grain depth cores; discards r > 0.65; skips soft fill.
export const SURF_CORE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in float vRim;
in float vSoft;
out vec4 o;
void main() {
  if (vSoft > 0.5) discard; // soft fill splats render in the halo pass only
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 0.4225) discard; // 0.65^2
  o = vec4(vColor.rgb, 1.0);
}
`;

// Pass 2: plush interior velvet fill — completely soft Gaussian falloff
// exp(-2.8 r^2) with premultiplied alpha 0.55-0.75 baked per splat, plus a
// light halo on the crisp grain; premultiplied output.
export const SURF_HALO_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in float vRim;
in float vSoft;
out vec4 o;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  if (vSoft > 0.5) {
    // Interior velvet fill (Fix 3): zero hard disc edges, seamless overlap.
    float f = exp(-2.8 * r2);
    o = vec4(vColor.rgb * f, vColor.a * f);
  } else {
    // Light halo on the crisp grain (speckle/midrib texture).
    float f = exp(-3.2 * r2);
    float op = 0.35 + 0.30 * clamp(vRim, 0.0, 1.0);
    float glow = 0.55 + 0.45 * clamp(vRim, 0.0, 1.0);
    o = vec4(vColor.rgb * f * glow, vColor.a * f * op);
  }
}
`;

// Depth-only prepass: writes the plush surface depth of ALL splats so the
// gossamer silk pass is properly occluded behind petal faces.
export const SURF_DEPTH_FS = `#version 300 es
precision highp float;
void main() {}
`;

export const SURF_CORE_VS = SURF_VS;
export const SURF_HALO_VS = SURF_VS;
export const SURF_DEPTH_VS = SURF_VS;
