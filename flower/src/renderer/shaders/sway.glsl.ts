/**
 * Shared SWAY_GLSL_CHUNK — the single source of truth for wind deformation,
 * injected at compile time into the SURF, FUZZ and CONN vertex shaders.
 * Identical base position + sway metadata => identical displaced position,
 * so petals, rim fuzz and gossamer endpoints never drift apart.
 */
export const SWAY_GLSL_CHUNK = /* glsl */`
uniform float uWind;
vec3 evalSway(vec3 p, vec4 m, float t, vec2 ptr) {
  // m = (flowerPhase, stemHeightWeight, petalTipWeight, edgeFactor)
  float h = m.y;
  float tip = m.z;
  float edge = m.w;
  float ph = m.x * 6.28318;
  float amp = 0.012 + 0.055 * tip + 0.032 * h + 0.008 * edge;
  float w = uWind;
  float s = (sin(t * 0.62 + ph + p.x * 0.60) * 0.55
            + sin(t * 1.31 + ph * 1.7 + p.y * 0.45) * 0.30
            + sin(t * 2.63 + ph * 2.3 + p.z * 0.90) * 0.15) * amp * w;
  float sz = (cos(t * 0.53 + ph * 1.3 + p.x * 0.40) * 0.50
             + sin(t * 1.87 + ph) * 0.20) * amp * 0.60 * w;
  float sy = sin(t * 0.90 + ph * 0.80) * amp * 0.18 * w;
  return vec3(p.x + s + ptr.x * (0.012 + 0.050 * tip),
              p.y + sy,
              p.z + sz + ptr.y * (0.012 + 0.050 * tip));
}
`;
