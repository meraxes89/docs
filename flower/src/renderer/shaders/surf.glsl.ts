/** Pass 1 (opaque depth core) + Pass 2 (velvet halo) programs for SURF (v2). */

import { SWAY_GLSL_CHUNK } from './sway.glsl.ts';

// Shared vertex stage: evalSway + strict micro-grain point sizing (Fix 1):
// perspective-scaled size MUST stay within [1.2, 3.0] * uDpr device px —
// never a giant disc anywhere on petals, stems, or anthers.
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
void main() {
  vec3 p = evalSway(aPos, aSway, uTime, uPointer);
  vec4 cp = uVP * vec4(p, 1.0);
  gl_Position = cp;
  gl_PointSize = clamp(aSplat.x * uPointScale / max(cp.w, 0.15), 1.2 * uDpr, 3.0 * uDpr);
  float fadeR = uCamDist * 0.45;
  float fade = clamp((uCamDist + fadeR - cp.w) * (1.2 / max(fadeR, 0.001)), 0.35, 1.0);
  float twinkle = 0.88 + 0.12 * sin(uTime * (1.1 + aSplat.z * 2.2) + aSplat.z * 41.0);
  vColor = vec4(aColor.rgb * fade * twinkle, aColor.a);
  vRim = aNormal.w;
}
`;

// Pass 1: tiny 1.2-2.2px grain depth cores; discards r > 0.65.
export const SURF_CORE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in float vRim;
out vec4 o;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 0.4225) discard; // 0.65^2 — continuous stipple without coin edges
  o = vec4(vColor.rgb, 1.0);
}
`;

// Pass 2: soft Gaussian velvet halo exp(-3.2 r^2) with subtle 0.35-0.65
// opacity for chalky light accumulation; premultiplied output.
export const SURF_HALO_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in float vRim;
out vec4 o;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float f = exp(-3.2 * r2);
  float op = 0.35 + 0.30 * clamp(vRim, 0.0, 1.0);
  float glow = 0.55 + 0.45 * clamp(vRim, 0.0, 1.0);
  o = vec4(vColor.rgb * f * glow, vColor.a * f * op);
}
`;

export const SURF_CORE_VS = SURF_VS;
export const SURF_HALO_VS = SURF_VS;
