/** Pass 1 (opaque depth core) + Pass 2 (velvet halo) programs for SURF. */

import { SWAY_GLSL_CHUNK } from './sway.glsl.ts';

// Shared vertex stage: evalSway + perspective point sizing + depth fade.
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
uniform vec2 uPointer;
out vec4 vColor;
out float vRim;
void main() {
  vec3 p = evalSway(aPos, aSway, uTime, uPointer);
  vec4 cp = uVP * vec4(p, 1.0);
  gl_Position = cp;
  gl_PointSize = clamp(aSplat.x * uPointScale / max(cp.w, 0.15), 1.0, 48.0);
  float fadeR = uCamDist * 0.45;
  float fade = clamp((uCamDist + fadeR - cp.w) * (1.2 / max(fadeR, 0.001)), 0.35, 1.0);
  float twinkle = 0.88 + 0.12 * sin(uTime * (1.1 + aSplat.z * 2.2) + aSplat.z * 41.0);
  vColor = vec4(aColor.rgb * fade * twinkle, aColor.a);
  vRim = aNormal.w;
}
`;

// Pass 1: crisp solid cores; discards outside r > 0.55; depth write ON.
export const SURF_CORE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in float vRim;
out vec4 o;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 0.3025) discard; // 0.55^2 — inner radial core only
  o = vec4(vColor.rgb, 1.0);
}
`;

// Pass 2: soft velvet halo ring beyond the core edge (never overwrites the
// crisp core written by pass 1) with rim glow boost; premultiplied output.
export const SURF_HALO_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in float vRim;
out vec4 o;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);
  if (r < 0.55) discard; // core zone is owned by pass 1
  float f = pow(clamp((1.0 - r) / 0.45, 0.0, 1.0), 1.9);
  float glow = 0.12 + vRim * 0.75; // interior splats stay crisp; rim splats glow
  o = vec4(vColor.rgb * f * glow, vColor.a * f);
}
`;

export const SURF_CORE_VS = SURF_VS;
export const SURF_HALO_VS = SURF_VS;
