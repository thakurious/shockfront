import * as THREE from 'three/webgpu';
import type { OpenWorld } from '../sim/openWorld';

const RUNGS = 4, BIG = 260000, SMALL = 1400, PER = (BIG / SMALL) ** (1 / RUNGS);
/** How far off the front was at most when its look was settled on: past this, its pattern grows in step with the distance. */
const REACH = 76667;
const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);

/** A plume thrown out of the front: where on its surface, how wide, and how far through its life. */
interface Plume { dir: THREE.Vector3; size: number; /** Its size as a share of how far off the front was when it went up. */ share: number; t: number; life: number; heat: number }
/** Lightning inside the front: where, and how long since it struck. */
interface Bolt { at: THREE.Vector3; t: number; life: number; power: number; wide: number }

const v = new THREE.Vector3(), side = new THREE.Vector3(), rise = new THREE.Vector3();

/**
 * What the dead star is doing. The front's pattern is four sizes of the same turbulence, each always growing and handing
 * over to the next, so the whole wall swells outward for ever. On top of that come things that happen once and suddenly:
 * plumes thrown out ahead of it, and lightning inside it. All of it is worked out here, where the light on the ships and
 * the sound can follow the same events the picture shows.
 */
export class Fury {
  readonly scales = new THREE.Vector4();
  readonly weights = new THREE.Vector4();
  readonly offsets = Array.from({ length: RUNGS }, () => new THREE.Vector4());
  readonly plumes = Array.from({ length: 3 }, () => ({ at: new THREE.Vector4(0, 0, 1, 1), how: new THREE.Vector4() }));
  readonly bolts = Array.from({ length: 3 }, () => ({ at: new THREE.Vector4(), wide: 1 }));
  /** Extra light on everything, 0 when it's quiet. */
  light = 0;
  onPlume: ((near: number, pan: THREE.Vector3) => void) | null = null;
  onBolt: ((near: number, pan: THREE.Vector3) => void) | null = null;

  private phase = 0.37;
  private readonly drift = Array.from({ length: RUNGS }, () => new THREE.Vector3().randomDirection());
  private readonly lastAway = new THREE.Vector3(NaN);
  private readonly erupting: Plume[] = [];
  private readonly striking: Bolt[] = [];
  private nextPlume = 2.5;
  private nextBolt = 1;

  /** Throw a plume out of the front towards a place, in absolute coordinates; or anywhere in sight. */
  erupt(w: OpenWorld, towards?: THREE.Vector3, size?: number) {
    if (this.erupting.length >= this.plumes.length) this.erupting.shift();
    const gap = Math.max(900, w.gap), away = w.away(w.player.pos, v).clone();
    const dir = towards ? towards.clone().sub(w.star).normalize() : this.spread(away, w, gap, 0.35, 1.7);
    // However far off you watch from, nothing it throws up is bigger than a fair piece of the star itself.
    const big = Math.min(size ?? gap * (0.26 + Math.random() * 0.34), w.radius * 0.11);
    this.erupting.push({ dir, size: big, share: big / gap, t: 0, life: 15 + Math.random() * 7, heat: 0.6 + Math.random() * 0.5 });
    this.onPlume?.(1 / (1 + gap / 26000), dir.clone().multiplyScalar(w.radius).add(w.star).sub(w.origin));
  }

  /** A direction from the star to somewhere on the front you could see, a given number of gaps to the side. */
  private spread(away: THREE.Vector3, w: OpenWorld, gap: number, from: number, to: number) {
    side.randomDirection().addScaledVector(away, -side.dot(away)).normalize();
    return away.clone().multiplyScalar(w.radius).addScaledVector(side, gap * (from + Math.random() * (to - from))).normalize();
  }

  update(w: OpenWorld, eye: THREE.Vector3, dt: number) {
    const heat = w.heat, gap = Math.max(300, w.gap), away = rise.copy(eye).add(w.origin).sub(w.star).normalize();
    // Every size grows by the same share each second, so nothing ever arrives: there is always more behind it.
    this.phase = (this.phase + (dt * (0.072 + 0.05 * heat)) / Math.log(PER)) % RUNGS;
    if (Number.isNaN(this.lastAway.x)) this.lastAway.copy(away);
    const moved = side.copy(away).sub(this.lastAway).multiplyScalar(w.radius);
    this.lastAway.copy(away);
    const far = Math.max(1, Math.min(w.gap, w.radius * 1.2) / REACH), slide = Math.log(far) / Math.log(BIG / SMALL);
    let sum = 0;
    const ls: number[] = [], ws: number[] = [];
    for (let i = 0; i < RUNGS; i++) {
      // The ladder of sizes slides up with distance, so from a million kilometres the wall is made of the same shapes it is from fifty.
      const raw = (i + this.phase) / RUNGS - slide, s = raw - Math.floor(raw), l = SMALL * far * (BIG / SMALL) ** s, k = smooth(0, 0.2, s) * (1 - smooth(0.8, 1, s)) * (l / (BIG * far)) ** 0.3;
      ls.push(l); ws.push(k); sum += k;
      const o = this.offsets[i], d = this.drift[i], f = (x: number) => x - Math.floor(x);
      // Each size also slides over the others, which is what makes it boil instead of just growing.
      o.set(f(o.x + moved.x / l + d.x * dt * 0.011), f(o.y + moved.y / l + d.y * dt * 0.011), f(o.z + moved.z / l + d.z * dt * 0.011), 0);
    }
    this.scales.set(ls[0], ls[1], ls[2], ls[3]);
    this.weights.set(ws[0] / sum, ws[1] / sum, ws[2] / sum, ws[3] / sum);

    if (dt > 0 && (this.nextPlume -= dt) <= 0) { this.nextPlume = (4.5 + Math.random() * 7) * (1 - 0.45 * heat); this.erupt(w); }
    if (dt > 0 && (this.nextBolt -= dt) <= 0) {
      // Storms come in bursts: a few strikes close together, then a wait.
      this.nextBolt = Math.random() < 0.62 ? 0.08 + Math.random() * 0.35 : (1.2 + Math.random() * 3) * (1 - 0.5 * heat);
      if (this.striking.length < this.bolts.length) {
        const at = this.spread(away, w, gap, 0, 1.5).multiplyScalar(w.radius - gap * 0.02).add(w.star), power = 0.5 + Math.random() ** 2;
        this.striking.push({ at, t: 0, life: 0.22 + Math.random() * 0.45, power, wide: Math.min(gap, w.radius * 0.4) * (0.1 + 0.16 * Math.random()) });
        this.onBolt?.((power * 0.7) / (1 + gap / 16000), at.clone().sub(w.origin));
      }
    }

    let light = 0;
    for (let i = this.erupting.length; i--;) if ((this.erupting[i].t += dt) > this.erupting[i].life) this.erupting.splice(i, 1);
    this.plumes.forEach((u, i) => {
      const e = this.erupting[i];
      if (!e) { u.how.set(0, 0, 0, 0); return; }
      // Out fast, then slower and slower as it spreads; white at first, then cooling into smoke.
      // A plume thrown up from far off is still the size it looked: it shrinks in step as the front closes on you.
      const k = e.t / e.life, up = 1 - Math.exp(-e.t * 0.55), hot = Math.exp(-e.t * 0.5) * e.heat, size = Math.min(e.size, e.share * gap, w.radius * 0.11);
      // Where on the front it stands, from the eye: worked out here, where numbers this size keep their metres.
      v.copy(e.dir).multiplyScalar(w.radius).add(w.star).sub(w.origin).sub(eye);
      u.at.set(v.x, v.y, v.z, size * (0.55 + 0.6 * up));
      u.how.set(size * 1.5 * up * (1 - k * k * k), hot, 0, 0);
      light += hot * 0.22;
    });
    for (let i = this.striking.length; i--;) if ((this.striking[i].t += dt) > this.striking[i].life) this.striking.splice(i, 1);
    this.bolts.forEach((u, i) => {
      const b = this.striking[i];
      if (!b) { u.at.set(0, 0, 0, 0); return; }
      const k = b.t / b.life, now = b.power * (1 - k) ** 1.5 * (0.45 + 0.55 * Math.abs(Math.sin(b.t * 41 + b.power * 9)));
      v.copy(b.at).sub(w.origin).sub(eye);
      u.at.set(v.x, v.y, v.z, now); u.wide = b.wide;
      light += now * 0.2;
    });
    this.light = light;
  }
}
