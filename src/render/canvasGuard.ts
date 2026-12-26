import type { WebGPURenderer } from 'three/webgpu';

/**
 * Some browser and driver combinations show a WebGPU canvas scrambled into small blocks at certain
 * sizes. Seen with Chrome 159 on Wayland, Mesa 26.3 and Intel Lunar Lake, where a bare canvas without
 * three.js does it too. The affected sizes follow no useful rule, so this asks the browser instead:
 * draw a known pattern into a spare canvas of that size, read it back through a 2D canvas (which takes
 * the same path as the screen), and if it comes back wrong use the nearest size that doesn't.
 *
 * Ported from Ashen Vale, where the problem was first tracked down. Each new size costs one probe of
 * roughly 12 ms. On unaffected systems every probe passes and sizes never change.
 */

const TOLERANCE = 6; // of 255, above any rounding or dithering
const COLUMNS = 12; // 1px wide columns read back per probe
const STEPS = [0, 16, -16, 32, -32, 48, -48, 64, -64];
const WGSL = `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[i], 0, 1);
}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return vec4f(fract(p.x / 256.0), fract(p.y / 256.0), 0.5, 1);
}`;

export type Size = readonly [width: number, height: number];

export class CanvasGuard {
  probes = 0;
  active: boolean;
  private readonly device: GPUDevice | null;
  private readonly live: GPUCanvasConfiguration | null;
  private readonly clean = new Map<string, boolean>();
  private readonly resolved = new Map<string, Size>();
  private kit: { config: GPUCanvasConfiguration; pipeline: GPURenderPipeline; read: CanvasRenderingContext2D } | null = null;
  private failedSearches = 0;

  /** `renderer` must already be initialised. */
  constructor(renderer: WebGPURenderer) {
    const backend = renderer.backend as unknown as { isWebGPUBackend?: boolean; device?: GPUDevice; context?: GPUCanvasContext };
    this.device = (backend.isWebGPUBackend && backend.device) || null;
    this.live = backend.context?.getConfiguration?.() ?? null;
    this.active = this.device !== null;
  }

  private setup(device: GPUDevice) {
    // Mirror the real canvas, because the affected sizes depend on its format.
    const format = this.live?.format ?? navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: WGSL });
    return {
      config: {
        device, format, alphaMode: this.live?.alphaMode ?? 'premultiplied',
        usage: this.live?.usage ?? GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      } satisfies GPUCanvasConfiguration,
      pipeline: device.createRenderPipeline({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format }] } }),
      read: document.createElement('canvas').getContext('2d', { willReadFrequently: true })!,
    };
  }

  private probe(w: number, h: number): boolean {
    const device = this.device!, { config, pipeline, read } = (this.kit ??= this.setup(device));
    this.probes++;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext('webgpu')!;
    context.configure(config);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
    pass.setPipeline(pipeline);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);

    read.canvas.width = COLUMNS;
    read.canvas.height = h;
    const xs = Array.from({ length: COLUMNS }, (_, k) => Math.min(w - 1, Math.floor(((k + 0.5) * w) / COLUMNS) + k * 7));
    xs.forEach((x, k) => read.drawImage(canvas, x, 0, 1, h, k, 0, 1, h));
    const data = read.getImageData(0, 0, COLUMNS, h).data;
    context.unconfigure();
    const expected = (px: number) => (((px + 0.5) % 256) / 256) * 255;
    for (let y = 1; y < h; y += 3) for (let k = 0; k < COLUMNS; k++) {
      const i = (y * COLUMNS + k) * 4;
      if (Math.abs(data[i] - expected(xs[k])) > TOLERANCE || Math.abs(data[i + 1] - expected(y)) > TOLERANCE) return false;
    }
    return true;
  }

  /** True when a canvas of this size reaches the screen intact. */
  isClean(w: number, h: number): boolean {
    if (!this.active) return true;
    const key = `${w},${h}`;
    let ok = this.clean.get(key);
    if (ok === undefined) {
      try {
        ok = this.probe(w, h);
      } catch (err) {
        console.warn('[canvasGuard] probe failed, guard disabled:', err);
        this.active = false;
        return true;
      }
      this.clean.set(key, ok);
    }
    return ok;
  }

  /** The nearest size that displays correctly: w x h itself when it's fine. */
  safeSize(w: number, h: number): Size {
    if (this.isClean(w, h)) return [w, h];
    const key = `${w},${h}`, known = this.resolved.get(key);
    if (known) return known;
    // Bad sizes come in bands of rows with clean gaps between, so changing the height usually settles it at once.
    for (const dw of STEPS) for (const dh of STEPS) {
      const size: Size = [w + dw, h + dh];
      if ((!dw && !dh) || size[0] < 64 || size[1] < 64) continue;
      if (!this.isClean(...size)) continue;
      if (!this.active) return [w, h];
      this.failedSearches = 0;
      this.resolved.set(key, size);
      console.info(`[canvasGuard] ${w}x${h} displays corrupted here, using ${size[0]}x${size[1]}`);
      return size;
    }
    // Nothing nearby reads back clean, so the check itself is probably unreliable here. Don't stall every resize on it.
    if (++this.failedSearches >= 2) {
      console.warn('[canvasGuard] no clean canvas size found, guard disabled');
      this.active = false;
    }
    this.resolved.set(key, [w, h]);
    return [w, h];
  }
}
