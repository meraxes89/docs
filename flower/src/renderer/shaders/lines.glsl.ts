/** Pass 2b (rim fuzz micro-hairs) + Pass 3 (gossamer filaments) line programs. */

import { SWAY_GLSL_CHUNK } from './sway.glsl.ts';

export const FUZZ_VS = `#version 300 es
${SWAY_GLSL_CHUNK}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
layout(location = 2) in vec4 aSway;
uniform mat4 uVP;
uniform float uTime;
uniform vec2 uPointer;
out vec4 vColor;
void main() {
  vec3 p = evalSway(aPos, aSway, uTime, uPointer);
  gl_Position = uVP * vec4(p, 1.0);
  vColor = aColor;
}
`;

export const FUZZ_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 o;
uniform float uTime;
void main() {
  float tw = 0.82 + 0.18 * sin(uTime * 2.3 + vColor.a * 37.0);
  o = vec4(vColor.rgb * vColor.a * tw, vColor.a);
}
`;

export const CONN_VS = `#version 300 es
${SWAY_GLSL_CHUNK}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
layout(location = 2) in vec4 aSway;
layout(location = 3) in vec4 aThreadMeta; // endpointT, sagAmount, shimmerPhase, lengthNorm
uniform mat4 uVP;
uniform float uTime;
uniform vec2 uPointer;
out vec4 vColor;
out vec3 vMeta;
void main() {
  vec3 p = evalSway(aPos, aSway, uTime, uPointer);
  gl_Position = uVP * vec4(p, 1.0);
  vColor = aColor;
  vMeta = aThreadMeta.xyz;
}
`;

export const CONN_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in vec3 vMeta;
out vec4 o;
uniform float uTime;
void main() {
  float t = vMeta.x;
  float sag = vMeta.y;
  float shim = vMeta.z;
  // Traveling shimmer along the silk; sag damps brightness at mid-span.
  float tw = 0.5 + 0.5 * sin(shim * 6.28318 + uTime * 2.4 + t * 7.0);
  float sagDim = 1.0 - 0.2 * sag * (1.0 - abs(t * 2.0 - 1.0));
  float a = vColor.a * sagDim * (0.88 + 0.12 * tw);
  o = vec4(vColor.rgb * (0.7 + 0.3 * tw), a);
}
`;
