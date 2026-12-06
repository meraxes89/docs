/** Allocation-free scalar math. Every routine writes into caller-provided storage,
 *  so the render loop performs zero JS heap allocation. */

export type Mat4 = Float32Array; // column-major, 16 entries
export type Vec3 = Float32Array;

export function mat4(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function mat4Perspective(out: Mat4, fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

export function mat4LookAt(out: Mat4, ex: number, ey: number, ez: number, cx: number, cy: number, cz: number): Mat4 {
  // f = normalize(center - eye)
  let fx = cx - ex, fy = cy - ey, fz = cz - ez;
  let l = Math.hypot(fx, fy, fz) || 1;
  fx /= l; fy /= l; fz /= l;
  // s = normalize(f x up)
  let sx = fy * 0 - fz * 1, sy = fz * 0 - fx * 0, sz = fx * 1 - fy * 0; // f x (0,1,0)
  l = Math.hypot(sx, sy, sz);
  if (l < 1e-6) { sx = 1; sy = 0; sz = 0; } else { sx /= l; sy /= l; sz /= l; } // eye ~ parallel to up
  // u = s x f
  const ux = sy * fz - sz * fy, uy = sz * fx - sx * fz, uz = sx * fy - sy * fx;
  out[0] = sx; out[1] = ux; out[2] = -fx; out[3] = 0;
  out[4] = sy; out[5] = uy; out[6] = -fy; out[7] = 0;
  out[8] = sz; out[9] = uz; out[10] = -fz; out[11] = 0;
  out[12] = -(sx * ex + sy * ey + sz * ez);
  out[13] = -(ux * ex + uy * ey + uz * ez);
  out[14] = fx * ex + fy * ey + fz * ez;
  out[15] = 1;
  return out;
}

/** out = a * b (column-major) */
export function mat4Mul(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

/** Cubic Bezier point (out = [x,y,z]). */
export function bezier3(out: Vec3, ax: number, ay: number, az: number,
  bx: number, by: number, bz: number, cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number, t: number): Vec3 {
  const it = 1 - t;
  const w0 = it * it * it, w1 = 3 * it * it * t, w2 = 3 * it * t * t, w3 = t * t * t;
  out[0] = ax * w0 + bx * w1 + cx * w2 + dx * w3;
  out[1] = ay * w0 + by * w1 + cy * w2 + dy * w3;
  out[2] = az * w0 + bz * w1 + cz * w2 + dz * w3;
  return out;
}

/**
 * Bishop (parallel-transport) frames along a polyline of `n` points.
 * Singularity-free: never crosses with the world up vector, so vertical stems
 * and steep arcs produce no NaN twists (naive cross(up, tangent) does).
 * frames: stride 9 per segment i (segment i connects p[i] -> p[i+1]):
 * [tx,ty,tz, nx,ny,nz, bx,by,bz]
 */
export function bishopFrames(frames: Float32Array, pts: Float32Array, n: number): void {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n - 1; i++) {
    const ax = pts[i * 3], ay = pts[i * 3 + 1], az = pts[i * 3 + 2];
    const bx = pts[i * 3 + 3], by = pts[i * 3 + 4], bz = pts[i * 3 + 5];
    let tx = bx - ax, ty = by - ay, tz = bz - az;
    let l = Math.hypot(tx, ty, tz) || 1;
    tx /= l; ty /= l; tz /= l;
    if (i === 0) {
      // Seed a normal perpendicular to the first tangent, away from world-up singularity.
      if (Math.abs(ty) > 0.99) { nx = 1; ny = 0; nz = 0; }
      else { nx = tz; ny = 0; nz = -tx; l = Math.hypot(nx, ny, nz) || 1; nx /= l; nz /= l; }
    } else {
      // Parallel transport: project previous normal onto plane perpendicular to new tangent.
      const d = nx * tx + ny * ty + nz * tz;
      nx -= d * tx; ny -= d * ty; nz -= d * tz;
      l = Math.hypot(nx, ny, nz);
      if (l < 1e-6) { nx = tz; ny = 0; nz = -tx; l = Math.hypot(nx, nz) || 1; }
      nx /= l; ny /= l; nz /= l;
    }
    const bxv = ty * nz - tz * ny, byv = tz * nx - tx * nz, bzv = tx * ny - ty * nx;
    const o = i * 9;
    frames[o] = tx; frames[o + 1] = ty; frames[o + 2] = tz;
    frames[o + 3] = nx; frames[o + 4] = ny; frames[o + 5] = nz;
    frames[o + 6] = bxv; frames[o + 7] = byv; frames[o + 8] = bzv;
  }
}

/** 3x3 rotation matrix (row-major 9 floats) from yaw(Y), pitch(X), roll(Z): M = Ry * Rx * Rz. */
export function eulerBasis(out: Float32Array, yaw: number, pitch: number, roll: number): Float32Array {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  // Ry * Rx
  const a00 = cy, a01 = sy * sp, a02 = sy * cp;
  const a10 = 0, a11 = cp, a12 = -sp;
  const a20 = -sy, a21 = cy * sp, a22 = cy * cp;
  // (Ry*Rx) * Rz
  out[0] = a00 * cr + a01 * sr;
  out[1] = -a00 * sr + a01 * cr;
  out[2] = a02;
  out[3] = a10 * cr + a11 * sr;
  out[4] = -a10 * sr + a11 * cr;
  out[5] = a12;
  out[6] = a20 * cr + a21 * sr;
  out[7] = -a20 * sr + a21 * cr;
  out[8] = a22;
  return out;
}

export function applyBasis(out: Vec3, m: Float32Array, x: number, y: number, z: number, o = 0): Vec3 {
  out[o] = m[0] * x + m[1] * y + m[2] * z;
  out[o + 1] = m[3] * x + m[4] * y + m[5] * z;
  out[o + 2] = m[6] * x + m[7] * y + m[8] * z;
  return out;
}

/**
 * Orthonormal row-major 3x3 basis mapping flower-local +Y onto the given
 * facing axis (row 1 = axis). Singularity-free helper choice like the
 * Bishop frames. Used by the v2 axis-specified bouquet composition.
 */
export function axisBasis(out: Float32Array, ax: number, ay: number, az: number): Float32Array {
  let l = Math.hypot(ax, ay, az) || 1;
  const yx = ax / l, yy = ay / l, yz = az / l;
  // helper perpendicular to the axis, away from the world-up singularity
  let hx = 0, hy = 0, hz = 1;
  if (Math.abs(yy) > 0.95) { hx = 1; hy = 0; hz = 0; }
  // x = normalize(helper x axis)
  let xx = hy * yz - hz * yy, xy = hz * yx - hx * yz, xz = hx * yy - hy * yx;
  l = Math.hypot(xx, xy, xz) || 1;
  xx /= l; xy /= l; xz /= l;
  // z = x x y
  const zx = xy * yz - xz * yy, zy = xz * yx - xx * yz, zz = xx * yy - xy * yx;
  // Column-major semantic: column 0/1/2 = images of local X/Y/Z, stored row-major.
  out[0] = xx; out[1] = yx; out[2] = zx;
  out[3] = xy; out[4] = yy; out[5] = zy;
  out[6] = xz; out[7] = yz; out[8] = zz;
  return out;
}

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (lo: number, hi: number, x: number): number => {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};
