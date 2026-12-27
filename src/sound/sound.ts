import { Vector3 } from 'three';
import type { OpenWorld } from '../sim/openWorld';
import type { Enemy, Shot, SimEvent } from '../sim/types';
import type { World } from '../sim/world';
import type { UiSound } from '../ui/shell';
import { Bank } from './bank';
import { Score, type Mood } from './score';

export interface Levels { master: number; effects: number; engine: number; interface: number; music: number }
interface Play { gain?: number; rate?: number; pan?: number; to?: number; /** Low-pass, Hz. */ dull?: number; delay?: number; /** How much of it the reverb gets. */ room?: number; bus?: AudioNode }
interface Hum { source: AudioBufferSourceNode; gain: GainNode }
type HumName = 'engine_low' | 'engine_mid' | 'engine_high' | 'thruster' | 'cabin' | 'front_far' | 'front_near' | 'charge' | 'mine_hold' | 'strain';

/** Beyond this many units a shot or a blast is a different sound, not a quieter one. */
const FAR = 260, VOICES = 44;
const rel = new Vector3(), v = new Vector3();

/** Everything you hear: recordings placed around the ship, the ship itself, and the score. */
export class Sound {
  private ctx: AudioContext | null = null;
  private readonly bank = new Bank();
  private end!: AudioNode;
  private master!: GainNode;
  private world!: GainNode; // guns, hits and blasts, before the hull muffles them
  private muffle!: BiquadFilterNode;
  private effects!: GainNode;
  private engine!: GainNode;
  private ui_!: GainNode;
  private music!: GainNode;
  private duck!: GainNode; // engines and score step back under a big blast
  private room!: GainNode;
  private hums = new Map<HumName, Hum>();
  private score: Score | null = null;
  private subOsc: OscillatorNode | null = null;
  private subGain: GainNode | null = null;
  private last = new Map<string, number>();
  private voices = 0;
  private heard = new WeakSet<Shot>();
  private passed = new Map<number, number>();
  private wasFighting = false;
  private scene: Mood['scene'] = 'title';
  private levels: Levels = { master: 0.6, effects: 1, engine: 0.8, interface: 0.8, music: 0.6 };
  /** Sitting inside: the hull takes the edge off everything outside it. */
  inside = false;

  /** Browsers only allow sound after a click or a key, so this is called from one. */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' })), gain = (to: AudioNode, value = 1) => { const g = c.createGain(); g.gain.value = value; g.connect(to); return g; };
    // Glue first, then a hard ceiling, so a dying capital ship is loud without clipping.
    const squash = c.createDynamicsCompressor(), top = c.createDynamicsCompressor();
    squash.threshold.value = -15; squash.knee.value = 12; squash.ratio.value = 3; squash.attack.value = 0.006; squash.release.value = 0.22;
    top.threshold.value = -2; top.knee.value = 0; top.ratio.value = 20; top.attack.value = 0.001; top.release.value = 0.08;
    squash.connect(top).connect(c.destination); this.end = top;
    this.master = gain(squash);
    this.effects = gain(this.master);
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.3; this.muffle.connect(this.effects);
    this.world = gain(this.muffle);
    this.duck = gain(this.master);
    this.engine = gain(this.duck);
    this.music = gain(this.duck);
    this.ui_ = gain(this.master);
    const space = c.createConvolver(); space.buffer = this.hall(); space.connect(this.muffle);
    this.room = gain(space, 0.5);
    // Deep sub-bass supernova dread bed (38-52 Hz) that intensifies with front proximity and hums ominously in planet umbra.
    const subOsc = c.createOscillator(), subLP = c.createBiquadFilter(), subGain = c.createGain();
    subOsc.type = 'triangle'; subOsc.frequency.value = 42;
    subLP.type = 'lowpass'; subLP.frequency.value = 95; subLP.Q.value = 1.2;
    subGain.gain.value = 0;
    subOsc.connect(subLP).connect(subGain).connect(this.effects);
    subOsc.start();
    this.subOsc = subOsc; this.subGain = subGain;
    this.setLevels(this.levels);
    this.score = new Score(c, this.music);
    void this.bank.decode(c).then(() => this.hum());
  }

  /** The tail everything shares: a long dark one, more like a hull ringing than a room. */
  private hall(): AudioBuffer {
    const c = this.ctx!, n = Math.floor(c.sampleRate * 2.4), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) { const t = i / n, k = 0.5 * (1 - t) ** 2 + 0.02; low += (Math.random() * 2 - 1 - low) * k; d[i] = low * Math.min(1, i / 900) * Math.exp(-t * 6.2); }
    }
    return b;
  }

  /** Things that never stop, only get louder and quieter. */
  private hum() {
    const c = this.ctx!, own: [HumName, AudioNode][] = [['engine_low', this.engine], ['engine_mid', this.engine], ['engine_high', this.engine], ['thruster', this.engine], ['cabin', this.engine], ['charge', this.effects], ['strain', this.effects], ['front_far', this.effects], ['front_near', this.effects], ['mine_hold', this.world]];
    for (const [name, out] of own) {
      const cue = this.bank.pick(name);
      if (!cue) continue;
      const source = c.createBufferSource(), gain = c.createGain();
      source.buffer = cue.buffer; source.loop = true;
      if (cue.loop) [source.loopStart, source.loopEnd] = cue.loop;
      gain.gain.value = 0;
      source.connect(gain).connect(out);
      source.start(0, (cue.loop?.[0] ?? 0) + Math.random() * 2);
      this.hums.set(name, { source, gain });
    }
  }
  private set(name: HumName, gain: number, rate = 1, ease = 0.08) {
    const h = this.hums.get(name), t = this.ctx!.currentTime;
    if (!h) return;
    h.gain.gain.setTargetAtTime(gain, t, ease);
    h.source.playbackRate.setTargetAtTime(rate, t, ease);
  }

  setLevels(l: Levels) {
    this.levels = { master: l.master, effects: l.effects, engine: l.engine, interface: l.interface, music: l.music };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // Squared, so the middle of a slider sounds like the middle.
    for (const [bus, k] of [[this.master, l.master ** 2 * 1.6], [this.effects, l.effects ** 2], [this.engine, l.engine ** 2 * 1.3], [this.ui_, l.interface ** 2 * 1.5], [this.music, l.music ** 2 * 1.35]] as const) bus.gain.setTargetAtTime(k, t, 0.02);
  }

  private play(name: string, o: Play = {}) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const gain = o.gain ?? 1, cue = gain > 0.004 && this.voices < VOICES ? this.bank.pick(name) : null;
    if (!cue) return;
    const t = c.currentTime + (o.delay ?? 0), s = c.createBufferSource(), g = c.createGain(), p = c.createStereoPanner(), ends: AudioNode[] = [g, p];
    s.buffer = cue.buffer;
    s.playbackRate.value = (o.rate ?? 1) * (0.96 + Math.random() * 0.08);
    g.gain.value = gain;
    p.pan.setValueAtTime(o.pan ?? 0, t);
    if (o.to !== undefined) p.pan.linearRampToValueAtTime(o.to, t + 1.2);
    let from: AudioNode = s;
    if (o.dull && o.dull < 15000) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.dull; f.Q.value = 0.3; from = s.connect(f); ends.push(f); }
    from.connect(g).connect(p).connect(o.bus ?? this.world);
    if (o.room) { const r = c.createGain(); r.gain.value = o.room; p.connect(r).connect(this.room); ends.push(r); }
    this.voices++;
    s.onended = () => { this.voices--; s.disconnect(); for (const n of ends) n.disconnect(); };
    s.start(t);
  }

  /** Synthesized crisp tactical hit-confirm / module-crack ping on the interface bus. */
  private ping(kind: 'hit' | 'crack') {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = kind === 'crack' ? 'triangle' : 'sine';
    if (kind === 'crack') {
      o.frequency.setValueAtTime(1420, t);
      o.frequency.exponentialRampToValueAtTime(2180, t + 0.085);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.14);
    } else {
      o.frequency.setValueAtTime(1550, t);
      o.frequency.exponentialRampToValueAtTime(980, t + 0.032);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.075, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.042);
    }
    o.connect(g).connect(this.ui_);
    o.start(t); o.stop(t + (kind === 'crack' ? 0.16 : 0.05));
    o.onended = () => { o.disconnect(); g.disconnect(); };
  }

  /** Synthesized metallic cabin airframe creak under heavy G-load or supernova shockwaves. */
  private creak(power = 0.6) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
    o.type = 'sawtooth';
    const base = 115 + Math.random() * 85;
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * (0.72 + Math.random() * 0.18), t + 0.42);
    f.type = 'bandpass'; f.frequency.value = base * 2.2; f.Q.value = 7;
    g.gain.setValueAtTime(0.0008, t);
    g.gain.linearRampToValueAtTime(Math.min(0.11, 0.04 + power * 0.06), t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.48);
    p.pan.value = (Math.random() * 2 - 1) * 0.55;
    o.connect(f).connect(g).connect(p).connect(this.engine);
    o.start(t); o.stop(t + 0.5);
    o.onended = () => { o.disconnect(); f.disconnect(); g.disconnect(); p.disconnect(); };
  }

  /** Colossal sub-bass seismic drop when a moon or planet is torn apart by the supernova. */
  private worldDrop() {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(72, t);
    o.frequency.exponentialRampToValueAtTime(22, t + 2.3);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 2.5);
    o.connect(g).connect(this.effects);
    o.start(t); o.stop(t + 2.55);
    o.onended = () => { o.disconnect(); g.disconnect(); };
  }

  /** Interface sounds: short and mechanical, like switchgear. */
  ui(s: UiSound) { if (s !== 'move' || this.every('move', 0.04)) this.play(`ui_${s}`, { bus: this.ui_ }); }

  /** True at most once per `gap` seconds, so crowds of the same sound don't turn to mush. */
  private every(key: string, gap: number) {
    const t = this.ctx?.currentTime ?? 0;
    if (t - (this.last.get(key) ?? -9) < gap) return false;
    this.last.set(key, t);
    return true;
  }

  /** Push the engines and the score down for a moment. */
  private step(depth: number, secs: number) {
    const t = this.ctx!.currentTime, g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - depth, t, 0.025);
    g.setTargetAtTime(1, t + 0.12 + secs * 0.35, secs * 0.4);
  }

  /** Where the game is, for the score. Anything but play also stops the ship's own noises. */
  at(scene: Mood['scene']) { this.scene = scene; }

  /** Once a frame, whatever is showing. `load` is how hard a heavy ship's engines and small thrusters are working; without it, speed stands in for both. */
  frame(w: World, active: boolean, load?: { thrust: number; jets: number }, dt = 1 / 60) {
    if (!this.ctx) return;
    const p = w.player, o = 'travel' in w ? (w as OpenWorld) : null, on = active && !p.dead ? 1 : 0, t = this.ctx.currentTime, fast = p.vel.length() / (o ? 260 : 80), burning = o?.travel === 'on' ? 1 : 0, push = load ? load.thrust : Math.min(1.4, fast);
    const sheltered = !!o?.sheltered;
    // Slipping behind a planet's dark umbra shadow muffles external noise to an eerie vacuum hush.
    this.muffle.frequency.setTargetAtTime(sheltered ? 1850 : this.inside ? 5200 : 20000, t, sheltered ? 0.25 : 0.14);
    const k = Math.min(1.6, push), roll = p.drifting ? 0.35 : 1, out = this.inside ? 0.72 : 1;
    this.set('engine_low', on * (0.34 + 0.5 * k * roll + 0.35 * burning), 0.82 + 0.28 * Math.min(1.4, fast) * roll + 0.25 * burning, 0.14);
    this.set('engine_mid', on * out * (0.05 + 0.46 * k * k * roll + 0.4 * burning), 0.8 + 0.34 * k + 0.35 * burning, 0.1);
    this.set('engine_high', on * out * (Math.max(0, k - 0.55) * 0.55 * roll + 0.75 * burning), 0.86 + 0.22 * k + 0.3 * burning, 0.12);
    this.set('thruster', on * (load ? load.jets ** 1.6 * 0.5 : Math.min(0.12, fast * 0.06)), 0.95 + (load?.jets ?? 0) * 0.15, 0.035);
    this.set('cabin', on * (this.inside ? 1.5 : 0.35), 1, 0.3);
    const heat = w.heat, frontCover = sheltered ? 0.32 : 1;
    this.set('front_far', on * frontCover * (0.12 + 0.85 * Math.min(1, heat * 1.6)), 0.9 + heat * 0.15, 0.4);
    this.set('front_near', on * frontCover * Math.max(0, heat - 0.35) ** 1.3 * 1.9, 0.92 + heat * 0.2, 0.3);
    // Deep sub-bass dread rumble scaling with proximity & subtly muting inside planet umbra.
    if (this.subGain && this.subOsc) {
      this.subGain.gain.setTargetAtTime(on * (0.02 + heat ** 1.4 * 0.22) * (sheltered ? 0.45 : 1), t, 0.35);
      this.subOsc.frequency.setTargetAtTime(36 + heat * 16, t, 0.4);
    }
    // Cockpit airframe stress creaks under high-G combat turns.
    if (on && this.inside && o && o.felt.length() > 52 && this.every('creak', 1.4)) this.creak(Math.min(1, (o.felt.length() - 45) / 55));
    const rip = w.tether.mode === 'rip' ? w.tether.strain : 0, charge = Math.max(...p.slots.map((s) => s?.charge ?? 0));
    this.set('strain', on * (rip ? 0.35 + rip * 1.1 : 0), 0.8 + rip * 0.55, 0.03);
    this.set('charge', on * charge * 1.1, 0.75 + charge * 0.85, 0.03);
    let mine = 0;
    for (const m of w.mines) if (m.arm <= 0 && !m.dead) mine = Math.max(mine, this.near(m.pos.distanceTo(p.pos)));
    this.set('mine_hold', on * mine * 1.1, 0.9 + mine * 0.2, 0.1);
    if (on) this.listen(w, o);
    let fight = 0;
    if (active) for (const e of w.enemies) if (e.pos.distanceToSquared(p.pos) < 1100 * 1100 || e.type === 'capital') fight = Math.max(fight, e.type === 'capital' ? 1.5 : e.type === 'hulk' ? 1.15 : 1);
    if (fight > 0 && !this.wasFighting && this.every('contact', 9)) this.play('contact', { bus: this.effects, gain: 0.9 });
    this.wasFighting = fight > 0;
    this.score?.update({ scene: this.scene, region: o?.regions[0]?.kind ?? null, fight, heat }, dt);
  }

  /** Things nobody announces: rounds going by, and ships. */
  private listen(w: World, o: OpenWorld | null) {
    const p = w.player;
    for (const s of w.shots) {
      if (!s.owner || this.heard.has(s)) continue;
      const d2 = rel.copy(s.pos).sub(p.pos).lengthSq();
      if (d2 > 60 * 60 || rel.dot(v.copy(s.vel).sub(p.vel)) < 0) continue;
      this.heard.add(s);
      // How far off its line was at the closest, not where it is by now.
      const miss = Math.sqrt(Math.max(0, d2 - (rel.dot(v) / v.length()) ** 2));
      if (miss < 16 && this.every('whizz', 0.05)) this.play('whizz', { gain: 1.1 - miss * 0.045, pan: this.side(rel, w) });
    }
    const near = o ? 70 : 34;
    for (const e of w.enemies) {
      if (e.type === 'capital') continue;
      const d = rel.copy(e.pos).sub(p.pos).length(), closing = -rel.dot(v.copy(e.vel).sub(p.vel)) / Math.max(1, d);
      if (d < near && closing > 45 && w.time - (this.passed.get(e.id) ?? -9) > 5 && this.every('pass', 0.8)) { this.passed.set(e.id, w.time); const from = this.side(rel, w); this.play('pass', { gain: 1.25 * (1 - d / near) + 0.35, pan: from, to: -from || 0.5, rate: this.weight(e), room: 0.15 }); }
    }
    if (this.passed.size > 60) this.passed.clear();
    if (p.shield < 18 && w.enemies.length && this.every('alarm', 6.5)) this.play('alarm', { bus: this.effects, gain: 0.8 });
  }
  private weight(e: Enemy) { return e.type === 'hulk' ? 0.72 : e.type === 'warden' ? 0.85 : e.type === 'lancer' ? 1.15 : 1; }
  private near(d: number) { return 1 / (1 + (d / 90) ** 1.6); }
  private side(from: Vector3, w: World) { const d = from.length(); return d > 4 ? (from.dot(w.right) / d) * 0.8 : 0; }

  /** Loudness, side and dullness of something happening at a point. */
  private place(pos: Vector3, w: World, reach = 1): Play & { gain: number; d: number } {
    rel.copy(pos).sub(w.player.pos);
    const d = rel.length(), behind = d > 4 ? Math.max(0, -rel.dot(w.fwd) / d) : 0;
    return { d, gain: this.near(d / reach), pan: this.side(rel, w), dull: Math.max(500, 19000 / (1 + (d / (150 * reach)) ** 1.35)) * (1 - behind * 0.35), delay: Math.min(0.6, d / 1500), room: Math.min(0.55, 0.1 + d / 700) };
  }
  private boom(name: string, at: ReturnType<Sound['place']>, gain: number, depth: number) {
    this.play(at.d > FAR && name !== 'boom_capital' ? 'boom_far' : name, { ...at, gain: Math.min(1.3, at.gain * gain) });
    const felt = Math.min(1, at.gain * depth);
    if (felt > 0.12) this.step(felt * 0.7, 0.5 + felt * 1.6);
  }

  handle(e: SimEvent, w: World) {
    if (!this.ctx) return;
    const at = (p: Vector3, reach = 1) => this.place(p, w, reach), own = (name: string, gain = 1, rate = 1, room = 0.12) => this.play(name, { bus: this.effects, gain, rate, room });
    switch (e.t) {
      case 'pulse': own('pulse', 0.8, 1, 0.1); break;
      case 'flak': {
        const rate = e.weapon === 'rotary' ? 1.55 : e.weapon === 'repeater' ? 1.75 : e.weapon === 'swarm' ? 1.25 : e.weapon === 'mortar' ? 0.62 : e.weapon === 'harpoon' ? 0.78 : e.hot ? 0.94 : 1;
        const gain = e.weapon === 'rotary' || e.weapon === 'repeater' ? 0.55 : 1;
        if (!e.owner) { own('flak', gain, rate, 0.22); this.step(e.weapon === 'rotary' ? 0.12 : 0.35, 0.4); break; }
        const p = at(e.pos, 1.5);
        if (this.every(p.d > FAR ? 'flak_far' : 'flak', 0.05)) this.play(p.d > FAR ? 'flak_far' : 'flak', { ...p, rate, gain: p.gain * gain * (p.d > FAR ? 1.6 : 0.8) });
        break;
      }
      case 'rail': {
        const rate = e.beam === 'arc' ? 1.45 : e.beam === 'lance' ? 1.18 : e.hot ? 0.95 : 1;
        if (!e.owner) { own('rail', 0.8 + 0.25 * Math.min(1, e.power), rate, 0.38); this.step(e.beam === 'rail' ? 0.6 : 0.32, 0.9); break; }
        const p = at(e.path[0], 2.2);
        this.play(p.d > FAR * 1.4 ? 'rail_far' : 'rail', { ...p, rate, gain: Math.max(0.12, p.gain) });
        const end = e.path[e.path.length - 1], along = v.copy(end).sub(e.path[0]), n = Math.min(1, Math.max(0, rel.copy(w.player.pos).sub(e.path[0]).dot(along) / Math.max(1, along.lengthSq())));
        const miss = rel.copy(e.path[0]).addScaledVector(along, n).sub(w.player.pos);
        if (miss.length() < 40) this.play('whizz', { gain: 1.3, rate: 0.7, pan: this.side(miss, w), room: 0.4 });
        break;
      }
      case 'mineLaunch': if (e.owner) this.play('mine_launch', at(e.pos)); else own('mine_launch'); break;
      case 'mineArm': this.play('mine_open', at(e.pos, 1.6)); break;
      case 'blast': this.boom(e.kind === 'mine' ? 'mine_blast' : 'boom', at(e.pos, 1.8), 1.2, 1.1); break;
      case 'spark': {
        const p = at(e.pos, 1.3);
        if (e.by === 'rail') { this.play('hit_rail', { ...at(e.pos, 2), gain: Math.max(0.15, at(e.pos, 2).gain) }); break; }
        if (e.kind === 'shield') { if (this.every('ward', 0.09)) this.play('shield', { ...p, gain: p.gain * 0.4, rate: 1.2 }); }
        else if (e.kind === 'rock') { if (this.every('hit_rock', 0.07)) this.play('hit_rock', p); }
        else if (this.every('hit', 0.04)) { this.play('hit', { ...p, gain: p.gain * 1.2 }); if (e.on) this.ping('hit'); }
        break;
      }
      case 'crack': this.play('crack', { ...at(e.pos, 1.8), dull: undefined }); this.ping('crack'); break;
      case 'rip': own('rip', 1, 1, 0.3); this.step(0.3, 0.6); break;
      case 'kill': {
        const big = e.enemy === 'capital' ? 2 : e.enemy === 'hulk' ? 1 : 0;
        if (big || this.every('boom', 0.06)) this.boom(['boom', 'boom_big', 'boom_capital'][big], at(e.pos, [1.7, 2.6, 9][big]), [1.15, 1.25, 1.3][big], [0.8, 1.2, 2][big]);
        break;
      }
      case 'impact': if (this.every('impact', 0.07)) this.play('impact', at(e.pos, 1 + Math.min(2, e.radius * 0.1))); break;
      case 'equip': own('equip', 1, 1, 0.05); break;
      case 'critical': own('spent', 1, 1, 0.05); break;
      case 'catch': own('catch', 0.9); break;
      case 'throw': own('throw', 1); break;
      case 'tetherFire': own('tether_fire', 0.9); break;
      case 'tetherLatch': this.play('tether_latch', at(e.pos, 2)); break;
      case 'tetherMiss': own('tether_miss', 0.8); break;
      case 'tetherCut': own('tether_miss', 0.5, 1.2); break;
      case 'dash': own('dash', 1); break;
      case 'driftKick': own('kick', 0.35 + 0.65 * Math.min(1, e.power)); break;
      case 'telegraph': {
        const p = at(e.pos, 2);
        if (e.kind === 'rail') this.play('warn_rail', { ...p, gain: Math.max(0.55, p.gain), dull: undefined, delay: 0 });
        else if (e.kind === 'flak' && this.every('warn', 0.14)) this.play('warn_flak', { ...p, gain: Math.max(0.35, p.gain * 0.9), dull: undefined, delay: 0 });
        break;
      }
      case 'hurt': {
        const pan = this.side(rel.copy(e.from).sub(w.player.pos), w) * 0.7;
        if (e.hull) { this.play('hull', { bus: this.effects, pan, room: 0.3 }); this.step(0.65, 1.4); if (this.every('alarm', 2)) this.play('alarm', { bus: this.effects, delay: 0.5 }); }
        else if (this.every('shield', 0.05)) this.play('shield', { bus: this.effects, pan, gain: 0.5 + Math.min(0.6, e.amount / 45), room: 0.1 });
        if ((e.cause === 'rock' || e.cause === 'ram') && this.every('impact', 0.15)) this.play('impact', { bus: this.effects, pan, room: 0.2 });
        break;
      }
      case 'driveReady': own('cleared', 1); break;
      case 'jump': own('burn_on', 1, 1.1, 0.3); break;
      case 'burnt': this.play('boom_far', at(e.pos, 2)); break;
      case 'dead': own('boom_big', 1.2, 0.95, 0.5); this.step(0.8, 2.5); break;
      case 'wave': if (e.hit) { own('wave', 0.45 + 0.6 * Math.min(1, e.power), 1, 0.2); this.step(0.35 + 0.35 * Math.min(1, e.power), 2.2); if (this.inside && e.power > 0.25) this.creak(e.power); } else own('wave_far', 0.5 + 0.5 * Math.min(1, e.power), 1, 0); break;
      case 'travel':
        if (e.state === 'spool') own('spool', 1, 1, 0);
        else if (e.state === 'on') { own('burn_on', 1, 1, 0.2); this.step(0.4, 1); }
        else { own('burn_off', 1, 1, 0.2); if (e.why === 'ambush') own('contact', 1.2, 0.92); }
        break;
      case 'place': case 'region': if (this.every('found', 3)) own('found', e.t === 'region' ? 1 : 0.8, 1, 0.2); break;
      case 'cleared': own('cleared', 1); break;
      case 'capital': if (e.state === 'arrive') { own('arrive', 1.1, 1, 0.3); this.step(0.5, 3); } break;
      case 'taken': own('swallowed', e.world ? 1.25 : 0.7, e.world ? 0.82 : 1, 0.25); if (e.world) { this.worldDrop(); this.step(0.55, 2.5); } break;
    }
  }

  /** The front, when it does something. Far off it's a groan you feel; close to, it cracks. */
  front(what: 'plume' | 'bolt', near: number, side: number) {
    if (what === 'plume') { if (this.every('plume', 1.6)) this.play('plume', { bus: this.effects, gain: 0.25 + 0.95 * near, pan: side * 0.6, dull: 700 + near * 14000, room: 0.25 }); }
    else if (this.every('bolt', 0.8)) this.play('bolt', { bus: this.effects, gain: 0.05 + 0.95 * near ** 1.3, pan: side * 0.8, dull: 500 + near * 16000, room: 0.3 });
  }

  /** For checking from outside. */
  get report() { return { state: this.ctx?.state, cues: this.bank.names.length, hums: this.hums.size, voices: this.voices, music: this.score?.playing ?? [], fight: this.score?.level ?? 0, end: this.end, buses: { effects: this.effects, engine: this.engine, music: this.music } }; }
}
