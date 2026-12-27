import * as THREE from 'three/webgpu';
import type { Piece } from './debris';
import { toGeometry, toPieces } from './forged';
import type { Delivery, Order } from './yard.worker';

/** Something on order: empty until it's been built. `want` is how big it looks, which decides who goes first. */
export interface Made { near: THREE.BufferGeometry | null; away: THREE.BufferGeometry | null; want: number; order: Order; gone: boolean; marks: number[]; scale: number; pieces: Piece[] }

/** Ships and wrecks are built off the main thread, one at a time, so a place can fill up ahead of you without a hitch. */
export class Yard {
  private readonly worker = new Worker(new URL('./yard.worker.ts', import.meta.url), { type: 'module' });
  private queue: Made[] = [];
  private busy: Made | null = null;

  constructor() {
    this.worker.onmessage = (e: MessageEvent<Delivery>) => {
      const m = this.busy, d = e.data;
      this.busy = null;
      if (m && !m.gone) {
        m.away?.dispose();
        m.near = d.near && toGeometry(d.near); m.away = toGeometry(d.away); m.marks = d.marks; m.scale = d.scale;
        m.pieces = toPieces(d.shards);
      }
      this.next();
    };
    this.worker.onerror = (e) => { console.error('yard:', e.message); this.busy = null; this.next(); };
  }

  get waiting() { return this.queue.length + Number(!!this.busy); }

  order(order: Order): Made {
    const m: Made = { near: null, away: null, want: 0, order, gone: false, marks: [], scale: 1, pieces: [] };
    this.queue.push(m);
    // Wait a beat, so everything ordered together is sorted together.
    queueMicrotask(() => this.next());
    return m;
  }

  /** Far enough off that the rough version will do. The rest is several megabytes a hull, and there are dozens about. */
  roughen(m: Made) {
    if (m.order.rough || !m.near) return;
    m.order = { ...m.order, rough: true };
    m.near.dispose(); m.near = null;
  }
  /** Close again: build it properly. The rough one stands in until then. */
  refine(m: Made) {
    if (!m.order.rough || this.busy === m) return;
    m.order = { ...m.order, rough: false };
    if (!this.queue.includes(m)) this.queue.push(m);
    this.next();
  }

  scrap(m?: Made) {
    if (!m) return;
    m.gone = true;
    m.near?.dispose(); m.away?.dispose();
    this.queue = this.queue.filter((o) => o !== m);
  }

  private next() {
    if (this.busy || !this.queue.length) return;
    const m = this.queue.reduce((a, b) => (b.want > a.want ? b : a));
    this.queue = this.queue.filter((o) => o !== m);
    this.busy = m;
    this.worker.postMessage(m.order);
  }
}
