import type { GPU } from 'ygg-engine';
import worldSrc from './shaders/world.wgsl?raw';
import edgesSrc from './shaders/edges.wgsl?raw';
import actorsSrc from './shaders/actors.wgsl?raw';
import compSrc from './shaders/composite.wgsl?raw';
import { INSTANCE_FLOATS } from './batch.js';
import { MAX_INSTANCES } from './config.js';

const F16: GPUTextureFormat = 'rgba16float';
const INSTANCE_BYTES = INSTANCE_FLOATS * 4;

export interface WorldCamera {
  pos: [number, number, number];
  fwd: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  tanHalfFov: number;
}

export interface FrameInput {
  time: number;
  cam: WorldCamera;
  sunWorld: readonly [number, number, number];
  sunScreen: readonly [number, number, number];
  tilt: number;
  viewHalf: [number, number];
  playfieldNdc: [number, number];
  shake: [number, number];
  flash: number;
  fade: number;
  wind: number;
  instances: Float32Array;
  instanceCount: number;
}

export interface GameRenderer {
  /** Fraction of canvas resolution the world raymarch runs at. */
  worldScale: number;
  render(f: FrameInput, present?: boolean): void;
  /** Render one frame offscreen and return it as a PNG data URL. */
  capture(f: FrameInput): Promise<string>;
}

export function createGameRenderer(gpu: GPU): GameRenderer {
  const { device, context, format, canvas } = gpu;

  const worldBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const actorBuf = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const compBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const instBuf = device.createBuffer({ size: MAX_INSTANCES * INSTANCE_BYTES, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const worldData = new Float32Array(24);
  const actorData = new Float32Array(12);
  const compData = new Float32Array(8);

  const mod = (label: string, code: string) => {
    const m = device.createShaderModule({ label, code });
    void m.getCompilationInfo().then(info => {
      for (const msg of info.messages) if (msg.type === 'error') console.error(`[galewing] ${label}.wgsl:${msg.lineNum}:${msg.linePos} ${msg.message}`);
    });
    return m;
  };
  const worldMod = mod('world', worldSrc);
  const edgesMod = mod('edges', edgesSrc);
  const actorMod = mod('actors', actorsSrc);
  const compMod = mod('composite', compSrc);

  const worldPipe = device.createRenderPipeline({
    label: 'world', layout: 'auto',
    vertex: { module: worldMod, entryPoint: 'vs' },
    fragment: { module: worldMod, entryPoint: 'fs', targets: [{ format: F16 }, { format: F16 }] },
  });
  const edgesPipe = device.createRenderPipeline({
    label: 'edges', layout: 'auto',
    vertex: { module: edgesMod, entryPoint: 'vs' },
    fragment: { module: edgesMod, entryPoint: 'fs', targets: [{ format: F16 }] },
  });
  const premult: GPUBlendState = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  };
  const actorPipe = device.createRenderPipeline({
    label: 'actors', layout: 'auto',
    vertex: {
      module: actorMod, entryPoint: 'vs',
      buffers: [{
        arrayStride: INSTANCE_BYTES, stepMode: 'instance',
        attributes: [0, 1, 2, 3].map(i => ({ shaderLocation: i, offset: i * 16, format: 'float32x4' as GPUVertexFormat })),
      }],
    },
    fragment: { module: actorMod, entryPoint: 'fs', targets: [{ format: F16, blend: premult }] },
  });
  const compPipes = new Map<GPUTextureFormat, GPURenderPipeline>();
  const compPipe = (fmt: GPUTextureFormat) => {
    let p = compPipes.get(fmt);
    if (!p) {
      p = device.createRenderPipeline({
        label: 'composite', layout: 'auto',
        vertex: { module: compMod, entryPoint: 'vs' },
        fragment: { module: compMod, entryPoint: 'fs', targets: [{ format: fmt }] },
      });
      compPipes.set(fmt, p);
    }
    return p;
  };
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

  const worldBG = device.createBindGroup({ layout: worldPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: worldBuf } }] });
  const actorBG = device.createBindGroup({ layout: actorPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: actorBuf } }] });

  // ─── Size-dependent targets ──────────────────────────────────
  let w = 0, h = 0, ww = 0, wh = 0;
  let wCol!: GPUTexture, wNrm!: GPUTexture, wFin!: GPUTexture, aTex!: GPUTexture;
  let edgesBG!: GPUBindGroup;
  const compBGs = new Map<GPUTextureFormat, GPUBindGroup>();

  const tex = (tw: number, th: number, fmt: GPUTextureFormat = F16) => device.createTexture({
    size: [tw, th], format: fmt,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
  });

  const self: GameRenderer = {
    worldScale: 0.75,
    render(f, present = true) {
      ensure();
      encode(f, present ? context.getCurrentTexture() : null, format);
    },
    async capture(f) {
      ensure();
      const fmt: GPUTextureFormat = 'rgba8unorm';
      const target = tex(w, h, fmt);
      encode(f, target, fmt);
      const bpr = Math.ceil((w * 4) / 256) * 256;
      const buf = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder();
      enc.copyTextureToBuffer({ texture: target }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
      device.queue.submit([enc.finish()]);
      await buf.mapAsync(GPUMapMode.READ);
      const src = new Uint8Array(buf.getMappedRange());
      const img = new ImageData(w, h);
      for (let y = 0; y < h; y++) img.data.set(src.subarray(y * bpr, y * bpr + w * 4), y * w * 4);
      buf.destroy(); target.destroy();
      const c2 = document.createElement('canvas');
      c2.width = w; c2.height = h;
      c2.getContext('2d')!.putImageData(img, 0, 0);
      return c2.toDataURL('image/png');
    },
  };

  function ensure() {
    const sw = Math.max(1, Math.round(canvas.width * self.worldScale));
    const sh = Math.max(1, Math.round(canvas.height * self.worldScale));
    if (canvas.width === w && canvas.height === h && sw === ww && sh === wh && wCol) return;
    w = canvas.width; h = canvas.height; ww = sw; wh = sh;
    for (const t of [wCol, wNrm, wFin, aTex]) t?.destroy();
    wCol = tex(ww, wh); wNrm = tex(ww, wh); wFin = tex(ww, wh); aTex = tex(w, h);
    edgesBG = device.createBindGroup({
      layout: edgesPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: wCol.createView() }, { binding: 1, resource: wNrm.createView() }],
    });
    compBGs.clear();
  }

  function compBG(fmt: GPUTextureFormat) {
    let bg = compBGs.get(fmt);
    if (!bg) {
      bg = device.createBindGroup({
        layout: compPipe(fmt).getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: sampler },
          { binding: 1, resource: wFin.createView() },
          { binding: 2, resource: aTex.createView() },
          { binding: 3, resource: { buffer: compBuf } },
        ],
      });
      compBGs.set(fmt, bg);
    }
    return bg;
  }

  function encode(f: FrameInput, target: GPUTexture | null, fmt: GPUTextureFormat) {
    const c = f.cam;
    worldData.set([
      ...c.pos, f.time,
      ...c.fwd, c.tanHalfFov,
      ...c.right, w / h,
      ...c.up, 0,
      ...f.sunWorld, 0,
      ww, wh, 1 / ww, 1 / wh,
    ]);
    device.queue.writeBuffer(worldBuf, 0, worldData);
    actorData.set([
      f.viewHalf[0], f.viewHalf[1], (f.viewHalf[1] * 2) / h, f.time,
      ...f.sunScreen, f.tilt,
      f.shake[0], f.shake[1], 0, 0,
    ]);
    device.queue.writeBuffer(actorBuf, 0, actorData);
    compData.set([w, h, f.time, f.flash, f.playfieldNdc[0], f.playfieldNdc[1], f.fade, f.wind]);
    device.queue.writeBuffer(compBuf, 0, compData);
    const n = Math.min(f.instanceCount, MAX_INSTANCES);
    if (n > 0) device.queue.writeBuffer(instBuf, 0, f.instances.buffer, f.instances.byteOffset, n * INSTANCE_BYTES);

    const enc = device.createCommandEncoder();
    const black = { r: 0, g: 0, b: 0, a: 0 };

    const wp = enc.beginRenderPass({
      colorAttachments: [
        { view: wCol.createView(), loadOp: 'clear', storeOp: 'store', clearValue: black },
        { view: wNrm.createView(), loadOp: 'clear', storeOp: 'store', clearValue: black },
      ],
    });
    wp.setPipeline(worldPipe); wp.setBindGroup(0, worldBG); wp.draw(3); wp.end();

    const ep = enc.beginRenderPass({ colorAttachments: [{ view: wFin.createView(), loadOp: 'clear', storeOp: 'store', clearValue: black }] });
    ep.setPipeline(edgesPipe); ep.setBindGroup(0, edgesBG); ep.draw(3); ep.end();

    const ap = enc.beginRenderPass({ colorAttachments: [{ view: aTex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: black }] });
    if (n > 0) {
      ap.setPipeline(actorPipe); ap.setBindGroup(0, actorBG); ap.setVertexBuffer(0, instBuf); ap.draw(6, n);
    }
    ap.end();

    if (target) {
      const cp = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: black }] });
      cp.setPipeline(compPipe(fmt)); cp.setBindGroup(0, compBG(fmt)); cp.draw(3); cp.end();
    }
    device.queue.submit([enc.finish()]);
  }

  return self;
}
