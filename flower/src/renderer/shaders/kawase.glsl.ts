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
  // Soft exponential tone map — unlike ACES it does not lift near-black haze,
  // so the obsidian background and petal cores stay high-contrast.
  vec3 bloom = max(texture(uBloom, vUV).rgb - 0.03, 0.0);
  vec3 hdr = texture(uScene, vUV).rgb + bloom * uBloomStrength * uBloomOn;
  vec3 col = 1.0 - exp(-hdr * 2.75);
  vec2 q = vUV * 2.0 - 1.0;
  float vig = 1.0 - 0.34 * dot(q, q);
  // Obsidian radial vignette: #08020c core -> #030105 rim.
  vec3 bg = mix(vec3(0.0314, 0.0078, 0.0471), vec3(0.0118, 0.0039, 0.0196), clamp(dot(q, q) * 0.55, 0.0, 1.0));
  o = vec4(col * vig + bg, 1.0);
}
`;
