/**
 * WebGL2Renderer: VAOs, 4-pass zero-sort render graph (core depth -> velvet
 * halo + rim fuzz -> gossamer additive -> 1/4-res dual Kawase bloom + ACES
 * composite), allocation-free per-frame camera math and context-loss recovery.
 */

import { CONN_STRIDE, FUZZ_STRIDE, SURF_STRIDE, type FrameState, type IBotanicalRenderer, type PackedScene } from '../core/contracts';
import { mat4, mat4LookAt, mat4Mul, mat4Perspective } from '../core/math';
import { CONN_FS, CONN_VS, FUZZ_FS, FUZZ_VS } from './shaders/lines.glsl.ts';
import { COMPOSITE_FS, FSQ_VS, KAWASE_DOWN_FS, KAWASE_UP_FS } from './shaders/kawase.glsl.ts';
import { SURF_CORE_FS, SURF_CORE_VS, SURF_DEPTH_FS, SURF_DEPTH_VS, SURF_HALO_FS, SURF_HALO_VS } from './shaders/surf.glsl.ts';

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

const FOV = 0.6283; // 36 deg
const CENTER_Y = -0.08;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.error('flower shader error:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    throw new Error('shader compile failed');
  }
  return s;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string, names: string[]): Prog {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    console.error('flower program link error:', gl.getProgramInfoLog(p));
    throw new Error('program link failed');
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const n of names) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}

export class WebGL2Renderer implements IBotanicalRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly canvas: HTMLCanvasElement;
  private readonly scene: PackedScene;
  private readonly hdr: boolean;

  private core!: Prog;
  private halo!: Prog;
  private depth!: Prog;
  private fuzz!: Prog;
  private conn!: Prog;
  private kdown!: Prog;
  private kup!: Prog;
  private comp!: Prog;

  private surfBuf!: WebGLBuffer;
  private fuzzBuf!: WebGLBuffer;
  private connBuf!: WebGLBuffer;
  private surfVAO!: WebGLVertexArrayObject;
  private fuzzVAO!: WebGLVertexArrayObject;
  private connVAO!: WebGLVertexArrayObject;
  private fsqVAO!: WebGLVertexArrayObject;

  private mainFB!: WebGLFramebuffer;
  private mainTex!: WebGLTexture;
  private depthRB: WebGLRenderbuffer | null = null;
  private halfAFB!: WebGLFramebuffer; private halfATex!: WebGLTexture;
  private halfBFB!: WebGLFramebuffer; private halfBTex!: WebGLTexture;
  private quarterFB!: WebGLFramebuffer; private quarterTex!: WebGLTexture;
  private W = 1; private H = 1; private hW = 1; private hH = 1; private qW = 1; private qH = 1;
  private cssW = 1; private cssH = 1; private dpr = 1;

  // Preallocated camera math (zero-GC render loop).
  private readonly proj = mat4();
  private readonly view = mat4();
  private readonly vp = mat4();
  private camDist = 3.35;

  constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, scene: PackedScene) {
    this.canvas = canvas;
    this.gl = gl;
    this.scene = scene;
    this.hdr = !!gl.getExtension('EXT_color_buffer_float');
    this.initGL();
  }

  private initGL(): void {
    const gl = this.gl;
    this.core = link(gl, SURF_CORE_VS, SURF_CORE_FS, ['uVP', 'uTime', 'uPointer', 'uWind', 'uPointScale', 'uCamDist', 'uDpr']);
    this.depth = link(gl, SURF_DEPTH_VS, SURF_DEPTH_FS, ['uVP', 'uTime', 'uPointer', 'uWind', 'uPointScale', 'uCamDist', 'uDpr']);
    this.halo = link(gl, SURF_HALO_VS, SURF_HALO_FS, ['uVP', 'uTime', 'uPointer', 'uWind', 'uPointScale', 'uCamDist', 'uDpr']);
    this.fuzz = link(gl, FUZZ_VS, FUZZ_FS, ['uVP', 'uTime', 'uPointer', 'uWind']);
    this.conn = link(gl, CONN_VS, CONN_FS, ['uVP', 'uTime', 'uPointer', 'uWind']);
    this.kdown = link(gl, FSQ_VS, KAWASE_DOWN_FS, ['uTex', 'uTexel']);
    this.kup = link(gl, FSQ_VS, KAWASE_UP_FS, ['uTex', 'uTexel']);
    this.comp = link(gl, FSQ_VS, COMPOSITE_FS, ['uScene', 'uBloom', 'uBloomStrength', 'uBloomOn']);

    // --- SURF interleaved VAO (32B stride).
    this.surfBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.surfBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.scene.surf, gl.STATIC_DRAW);
    this.surfVAO = this.makeVAO(this.surfBuf, SURF_STRIDE, [
      [0, gl.FLOAT, 3, 0, false],
      [1, gl.UNSIGNED_BYTE, 4, 12, true],
      [2, gl.UNSIGNED_SHORT, 4, 16, true],
      [3, gl.UNSIGNED_BYTE, 4, 24, true],
      [4, gl.BYTE, 4, 28, true],
    ]);
    // --- FUZZ interleaved VAO (24B stride).
    this.fuzzBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fuzzBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.scene.fuzz, gl.STATIC_DRAW);
    this.fuzzVAO = this.makeVAO(this.fuzzBuf, FUZZ_STRIDE, [
      [0, gl.FLOAT, 3, 0, false],
      [1, gl.UNSIGNED_BYTE, 4, 12, true],
      [2, gl.UNSIGNED_SHORT, 4, 16, true],
    ]);
    // --- CONN interleaved VAO (32B stride).
    this.connBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.connBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.scene.conn, gl.STATIC_DRAW);
    this.connVAO = this.makeVAO(this.connBuf, CONN_STRIDE, [
      [0, gl.FLOAT, 3, 0, false],
      [1, gl.UNSIGNED_BYTE, 4, 12, true],
      [2, gl.UNSIGNED_SHORT, 4, 16, true],
      [3, gl.UNSIGNED_SHORT, 4, 24, true],
    ]);
    this.fsqVAO = gl.createVertexArray()!;
    this.resize(this.cssW, this.cssH, this.dpr);
  }

  private makeVAO(buf: WebGLBuffer, stride: number, attrs: Array<[number, number, number, number, boolean]>): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (const [loc, type, size, off, norm] of attrs) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, norm, stride, off);
    }
    gl.bindVertexArray(null);
    return vao;
  }

  private makeTarget(w: number, h: number, depth: boolean): [WebGLFramebuffer, WebGLTexture, WebGLRenderbuffer | null] {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let rb: WebGLRenderbuffer | null = null;
    if (depth) {
      rb = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [fb, tex, rb];
  }

  private destroyTargets(): void {
    const gl = this.gl;
    for (const [fb, tex, rb] of [[this.mainFB, this.mainTex, this.depthRB], [this.halfAFB, this.halfATex, null], [this.halfBFB, this.halfBTex, null], [this.quarterFB, this.quarterTex, null]] as Array<[WebGLFramebuffer | null, WebGLTexture | null, WebGLRenderbuffer | null]>) {
      if (fb) gl.deleteFramebuffer(fb);
      if (tex) gl.deleteTexture(tex);
      if (rb) gl.deleteRenderbuffer(rb);
    }
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    const gl = this.gl;
    this.cssW = Math.max(1, cssW); this.cssH = Math.max(1, cssH); this.dpr = Math.max(0.25, dpr);
    const w = Math.max(1, Math.round(this.cssW * this.dpr));
    const h = Math.max(1, Math.round(this.cssH * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (this.mainFB && w === this.W && h === this.H) return;
    this.W = w; this.H = h;
    this.hW = Math.max(1, w >> 1); this.hH = Math.max(1, h >> 1);
    this.qW = Math.max(1, this.hW >> 1); this.qH = Math.max(1, this.hH >> 1);
    this.destroyTargets();
    const main = this.makeTarget(w, h, true);
    this.mainFB = main[0]; this.mainTex = main[1]; this.depthRB = main[2];
    const halfA = this.makeTarget(this.hW, this.hH, false);
    this.halfAFB = halfA[0]; this.halfATex = halfA[1];
    const halfB = this.makeTarget(this.hW, this.hH, false);
    this.halfBFB = halfB[0]; this.halfBTex = halfB[1];
    const quarter = this.makeTarget(this.qW, this.qH, false);
    this.quarterFB = quarter[0]; this.quarterTex = quarter[1];
    const aspect = w / h;
    const t = Math.tan(FOV / 2);
    // Tight macro framing; portrait viewports pull back smoothly by aspect^-0.35
    // so the hero blooms still fill 85-95% of the viewport width. Base 2.75 is
    // the checklist-calibrated tightest distance that keeps the bouquet at
    // ~90% width fill with pure-black corners (2.35 covered >100% of the frame).
    this.camDist = aspect < 1.0 ? 2.75 / Math.pow(aspect, 0.35) : 2.75;
    mat4Perspective(this.proj, FOV, aspect, 0.5, 16.0);
    const pointScale = h / (2 * t);
    for (const pr of [this.core, this.halo, this.depth]) {
      gl.useProgram(pr.p);
      gl.uniform1f(pr.u.uPointScale, pointScale);
      gl.uniform1f(pr.u.uDpr, this.dpr);
    }
  }

  render(s: FrameState): void {
    const gl = this.gl;
    // Camera: subtle damped parallax orbit.
    const yaw = s.pointerX * 0.10, pitch = 0.0128 - s.pointerY * 0.07;
    const cp = Math.cos(pitch);
    mat4LookAt(this.view,
      Math.sin(yaw) * cp * this.camDist, CENTER_Y + Math.sin(pitch) * this.camDist, Math.cos(yaw) * cp * this.camDist,
      0, CENTER_Y, 0);
    mat4Mul(this.vp, this.proj, this.view);

    // Pass 0 — gossamer silk web, drawn FIRST (behind everything): the plush
    // velvet fill then dims threads crossing petal faces, so the luminous
    // horizontal bridges read only across the black void between blooms.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mainFB);
    gl.viewport(0, 0, this.W, this.H);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    // Depth-only prepass of all plush surface splats: the silk pass below is
    // properly occluded behind petal faces, bright only in the black void.
    gl.colorMask(false, false, false, false);
    gl.useProgram(this.depth.p);
    this.setSwayUniforms(this.depth, s);
    gl.uniform1f(this.depth.u.uCamDist, this.camDist);
    gl.bindVertexArray(this.surfVAO);
    gl.drawArrays(gl.POINTS, 0, s.surfCount);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(this.conn.p);
    this.setSwayUniforms(this.conn, s);
    gl.bindVertexArray(this.connVAO);
    gl.drawArrays(gl.LINES, 0, s.connVerts);

    // The prepass depth served only to occlude the silk; discard it so the
    // translucent velvet fill can accumulate freely (alpha particles must
    // never depth-test against each other), then rebuild core depth.
    // NOTE: depth clears are gated by depthMask — re-enable it for the clear.
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.depthMask(false);

    // Pass 1 — crisp depth cores (opaque, depth write).
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.useProgram(this.core.p);
    this.setSwayUniforms(this.core, s);
    gl.uniform1f(this.core.u.uCamDist, this.camDist);
    gl.bindVertexArray(this.surfVAO);
    gl.drawArrays(gl.POINTS, 0, s.surfCount);

    // Pass 2 — plush velvet fill + feathery rim fuzz (premultiplied alpha).
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.halo.p);
    this.setSwayUniforms(this.halo, s);
    gl.uniform1f(this.halo.u.uCamDist, this.camDist);
    gl.drawArrays(gl.POINTS, 0, s.surfCount);
    gl.useProgram(this.fuzz.p);
    this.setSwayUniforms(this.fuzz, s);
    gl.bindVertexArray(this.fuzzVAO);
    gl.drawArrays(gl.LINES, 0, s.fuzzVerts);

    // Pass 3 — bloom chain runs BEFORE the gossamer pass so the additive
    // silk threads are excluded from the bloom source (dense overlapping
    // bridges glow softly instead of smearing into solid white bands).
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.fsqVAO);
    if (s.bloomOn) {
      gl.useProgram(this.kdown.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.mainTex);
      gl.uniform1i(this.kdown.u.uTex, 0);
      gl.uniform2f(this.kdown.u.uTexel, 1 / this.W, 1 / this.H);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.halfAFB);
      gl.viewport(0, 0, this.hW, this.hH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindTexture(gl.TEXTURE_2D, this.halfATex);
      gl.uniform2f(this.kdown.u.uTexel, 1 / this.hW, 1 / this.hH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.quarterFB);
      gl.viewport(0, 0, this.qW, this.qH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.useProgram(this.kup.p);
      gl.uniform1i(this.kup.u.uTex, 0);
      gl.bindTexture(gl.TEXTURE_2D, this.quarterTex);
      gl.uniform2f(this.kup.u.uTexel, 1 / this.qW, 1 / this.qH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.halfBFB);
      gl.viewport(0, 0, this.hW, this.hH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Composite to the default framebuffer.
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.fsqVAO);
    gl.useProgram(this.comp.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mainTex);
    gl.uniform1i(this.comp.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, s.bloomOn ? this.halfBTex : this.halfATex);
    gl.uniform1i(this.comp.u.uBloom, 1);
    gl.uniform1f(this.comp.u.uBloomStrength, 0.26);
    gl.uniform1f(this.comp.u.uBloomOn, s.bloomOn ? 1 : 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.W, this.H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private setSwayUniforms(pr: Prog, s: FrameState): void {
    const gl = this.gl;
    gl.uniformMatrix4fv(pr.u.uVP, false, this.vp);
    gl.uniform1f(pr.u.uTime, s.time);
    gl.uniform1f(pr.u.uWind, s.wind);
    gl.uniform2f(pr.u.uPointer, s.pointerX, s.pointerY);
  }

  /** Rebuild all GPU resources after webglcontextrestored (buffers are retained). */
  rebuild(): void {
    this.initGL();
  }

  dispose(): void {
    const gl = this.gl;
    this.destroyTargets();
    for (const vao of [this.surfVAO, this.fuzzVAO, this.connVAO, this.fsqVAO]) {
      if (vao) gl.deleteVertexArray(vao);
    }
    for (const b of [this.surfBuf, this.fuzzBuf, this.connBuf]) {
      if (b) gl.deleteBuffer(b);
    }
    for (const pr of [this.core, this.halo, this.fuzz, this.conn, this.kdown, this.kup, this.comp]) {
      if (pr?.p) gl.deleteProgram(pr.p);
    }
  }
}
