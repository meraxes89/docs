/** Pass 4: 1/4-res Dual Kawase downsample/upsample bloom + ACES tone-mapped composite. */

export const FSQ_VS = `#version 300 es
out vec2 vUV;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUV = (p + 1.0) * 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const KAWASE_DOWN_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
in vec2 vUV;
out vec4 o;
void main() {
  vec4 c = texture(uTex, vUV) * 4.0;
  c += texture(uTex, vUV + uTexel * vec2(-0.5, -0.5));
  c += texture(uTex, vUV + uTexel * vec2( 0.5, -0.5));
  c += texture(uTex, vUV + uTexel * vec2(-0.5,  0.5));
  c += texture(uTex, vUV + uTexel * vec2( 0.5,  0.5));
  o = c / 8.0;
}
`;

export const KAWASE_UP_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
in vec2 vUV;
out vec4 o;
void main() {
  vec4 c = texture(uTex, vUV + uTexel * vec2(-1.0,  1.0)) * 2.0;
  c += texture(uTex, vUV + uTexel * vec2( 1.0,  1.0)) * 2.0;
  c += texture(uTex, vUV + uTexel * vec2(-1.0, -1.0)) * 2.0;
  c += texture(uTex, vUV + uTexel * vec2( 1.0, -1.0)) * 2.0;
  c += texture(uTex, vUV + uTexel * vec2(-2.0,  0.0));
  c += texture(uTex, vUV + uTexel * vec2( 2.0,  0.0));
  c += texture(uTex, vUV + uTexel * vec2( 0.0, -2.0));
  c += texture(uTex, vUV + uTexel * vec2( 0.0,  2.0));
  o = c / 12.0;
}
`;

export const COMPOSITE_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uBloomOn;
in vec2 vUV;
out vec4 o;
void main() {
  // Soft exponential tone map — unlike ACES it does not lift near-black haze.
  // Pure pitch-black void (Fix 5): zero purple/grey fog, zero background vignette.
  vec3 bloom = max(texture(uBloom, vUV).rgb - 0.03, 0.0);
  vec3 hdr = texture(uScene, vUV).rgb + bloom * uBloomStrength * uBloomOn;
  o = vec4(1.0 - exp(-hdr * 2.75), 1.0);
}
`;
