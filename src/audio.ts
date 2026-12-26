import type { Vector3 } from 'three';
import type { SimEvent } from './sim/types';
import type { World } from './sim/world';

/** All sound is synthesised, so there are no files to load. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private engine!: { osc: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode; hiss: GainNode };
  private strain!: { osc: OscillatorNode; gain: GainNode };
  private charge!: { osc: OscillatorNode; gain: GainNode };
  private last = new Map<string, number>();
  volume = 0.6;

  /** Browsers only allow sound after a click, so this is called from one. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext());
    const squash = c.createDynamicsCompressor();
    squash.threshold.value = -16;
    squash.ratio.value = 5;
    this.out = c.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(squash).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const osc = c.createOscillator(), sub = c.createOscillator(), filter = c.createBiquadFilter(), gain = c.createGain();
    osc.type = 'sawtooth'; sub.type = 'triangle';
    filter.type = 'lowpass'; gain.gain.value = 0;
    osc.connect(filter); sub.connect(filter); filter.connect(gain).connect(this.out);
    const air = c.createBufferSource(), band = c.createBiquadFilter(), hiss = c.createGain();
    air.buffer = this.noise; air.loop = true; band.type = 'bandpass'; band.frequency.value = 900; hiss.gain.value = 0;
    air.connect(band).connect(hiss).connect(this.out);
    osc.start(); sub.start(); air.start();
    this.engine = { osc, sub, filter, gain, hiss };
    this.strain = this.drone('sawtooth');
    this.charge = this.drone('triangle');
  }

  private drone(type: OscillatorType) {
    const c = this.ctx!, osc = c.createOscillator(), gain = c.createGain();
    osc.type = type; gain.gain.value = 0;
    osc.connect(gain).connect(this.out);
    osc.start();
    return { osc, gain };
  }

  setVolume(v: number) { this.volume = v; if (this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }

  private tone(type: OscillatorType, f0: number, f1: number, len: number, vol: number, pan = 0, delay = 0) {
    const c = this.ctx!, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    p.pan.value = pan;
    o.connect(g).connect(p).connect(this.out);
    o.start(t); o.stop(t + len + 0.02);
  }

  private hit(type: BiquadFilterType, f0: number, f1: number, len: number, vol: number, pan = 0, q = 0.8) {
    const c = this.ctx!, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
    s.buffer = this.noise;
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + len);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    p.pan.value = pan;
    s.connect(f).connect(g).connect(p).connect(this.out);
    s.start(t, Math.random() * 1.5, len + 0.02);
  }

  /** True at most once per `gap` seconds, so crowds of the same sound don't turn to mush. */
  private every(key: string, gap: number) {
    const t = this.ctx!.currentTime;
    if (t - (this.last.get(key) ?? -9) < gap) return false;
    this.last.set(key, t);
    return true;
  }

  frame(w: World, active: boolean) {
    if (!this.ctx) return;
    const p = w.player, t = this.ctx.currentTime, on = active && !p.dead ? 1 : 0, speed = p.vel.length(), k = speed / 80;
    this.engine.osc.frequency.setTargetAtTime(42 + k * 34 + (p.drifting ? -10 : 0), t, 0.08);
    this.engine.sub.frequency.setTargetAtTime(31 + k * 18, t, 0.08);
    this.engine.filter.frequency.setTargetAtTime(p.drifting ? 130 : 180 + k * 420, t, 0.08);
    this.engine.gain.gain.setTargetAtTime(on * (0.06 + 0.05 * Math.min(1.5, k)), t, 0.08);
    this.engine.hiss.gain.setTargetAtTime(on * Math.min(0.09, k * k * 0.028), t, 0.1);
    const rip = w.tether.mode === 'rip' ? w.tether.strain : 0;
    this.strain.osc.frequency.setTargetAtTime(70 + rip * 260, t, 0.02);
    this.strain.gain.gain.setTargetAtTime(on * rip * 0.13, t, 0.02);
    const c = Math.max(...p.slots.map((s) => s?.charge ?? 0));
    this.charge.osc.frequency.setTargetAtTime(180 + c * 720, t, 0.02);
    this.charge.gain.gain.setTargetAtTime(on * c * 0.09, t, 0.02);
  }

  handle(e: SimEvent, w: World) {
    if (!this.ctx) return;
    // Volume by distance and left/right by which side of the view it's on.
    const place = (p: Vector3): [number, number] => {
      const dx = p.x - w.player.pos.x, dy = p.y - w.player.pos.y, dz = p.z - w.player.pos.z, d = Math.hypot(dx, dy, dz);
      const side = d > 4 ? (dx * w.right.x + dy * w.right.y + dz * w.right.z) / d : 0;
      return [1 / (1 + (d / 70) ** 2), side * 0.75];
    };
    const r = 0.94 + Math.random() * 0.12;
    switch (e.t) {
      case 'pulse': this.tone('square', 1150 * r, 260, 0.07, 0.05); break;
      case 'flak': {
        const [v, pan] = e.owner ? place(e.pos) : [1, 0];
        this.hit('lowpass', 3800, 180, 0.28, 0.5 * v, pan);
        this.tone('sine', 170 * r, 42, 0.2, 0.5 * v, pan);
        break;
      }
      case 'rail': {
        const [v, pan] = e.owner ? place(e.path[0]) : [1, 0];
        this.tone('sawtooth', 2100 * r, 60, 0.42, 0.3 * v, pan);
        this.tone('sine', 120, 30, 0.5, 0.6 * v, pan);
        this.hit('highpass', 5200, 900, 0.32, 0.25 * v, pan);
        break;
      }
      case 'mineLaunch': this.tone('sine', 260, 90, 0.25, 0.3, place(e.pos)[1]); break;
      case 'mineArm': { const [v, pan] = place(e.pos); this.tone('sine', 58, 34, 1.6, 0.6 * v, pan); this.tone('triangle', 420, 80, 0.7, 0.14 * v, pan); break; }
      case 'blast': { const [v, pan] = place(e.pos); this.boom(1.2 * v, pan, 0.9); break; }
      case 'spark': if (e.kind === 'hull' && this.every('tick', 0.035)) this.tone('triangle', 2500 * r, 1500, 0.035, 0.07 * place(e.pos)[0], place(e.pos)[1]); break;
      case 'crack': { const [v, pan] = place(e.pos); this.tone('triangle', 900, 1900, 0.1, 0.3 * v, pan); this.tone('triangle', 1350, 2850, 0.16, 0.24 * v, pan, 0.05); this.hit('bandpass', 3400, 1500, 0.2, 0.5 * v, pan, 2); break; }
      case 'rip': this.hit('bandpass', 700, 3800, 0.24, 0.9, 0, 1.6); this.tone('sawtooth', 330, 50, 0.3, 0.3); this.tone('sine', 95, 34, 0.4, 0.7); break;
      case 'kill': if (this.every('kill', 0.05)) { const [v, pan] = place(e.pos); this.boom((e.enemy === 'hulk' ? 1.5 : 0.75) * Math.max(0.25, v), pan, e.enemy === 'hulk' ? 1.6 : 0.6); } break;
      case 'impact': this.hit('lowpass', 1600, 120, 0.22, 0.5 * place(e.pos)[0], place(e.pos)[1]); break;
      case 'equip': [523, 784, 1047].forEach((f, i) => this.tone('triangle', f, f, 0.12, 0.17, 0, i * 0.05)); break;
      case 'critical': [880, 660].forEach((f, i) => this.tone('square', f, f, 0.1, 0.07, 0, i * 0.11)); break;
      case 'catch': this.tone('triangle', 420, 620, 0.09, 0.2); break;
      case 'throw': this.hit('bandpass', 500, 2600, 0.2, 0.5, 0, 1.2); this.tone('sine', 200, 520, 0.14, 0.22); break;
      case 'tetherFire': this.tone('triangle', 640, 1700, 0.09, 0.12); break;
      case 'tetherLatch': this.tone('square', 1500, 700, 0.05, 0.1); break;
      case 'tetherMiss': this.tone('triangle', 300, 190, 0.09, 0.12); break;
      case 'dash': this.hit('bandpass', 2400, 320, 0.34, 0.6, 0, 0.9); break;
      case 'driftKick': this.hit('bandpass', 420, 2300, 0.32, 0.55 * e.power, 0, 0.9); this.tone('sawtooth', 70, 160, 0.26, 0.16 * e.power); break;
      case 'telegraph': {
        const [v, pan] = place(e.pos);
        if (e.kind === 'rail') this.tone('sawtooth', 260, 1050, 1.25, 0.12 * Math.max(0.5, v), pan);
        else if (e.kind === 'flak' && this.every('warn', 0.1)) this.tone('square', 740, 740, 0.07, 0.09 * Math.max(0.4, v), pan);
        break;
      }
      case 'hurt': this.hit('lowpass', e.hull ? 2600 : 1500, 90, e.hull ? 0.6 : 0.22, e.hull ? 1 : 0.55); if (e.hull) this.tone('sawtooth', 210, 45, 0.6, 0.4); break;
      case 'spawn': if (this.every('spawn', 0.12)) this.tone('sine', 900, 90, 0.4, 0.13, place(e.pos)[1]); break;
      case 'waveClear': [392, 523, 659].forEach((f, i) => this.tone('triangle', f, f, 0.3, 0.13, 0, i * 0.08)); break;
      case 'dead': this.boom(1.6, 0, 2.2); break;
    }
  }

  private boom(v: number, pan: number, len: number) {
    this.hit('lowpass', 2200, 50, len, 0.85 * v, pan);
    this.tone('sine', 110, 24, len * 0.8, 0.8 * v, pan);
  }
}
