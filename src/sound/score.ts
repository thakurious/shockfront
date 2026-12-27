import type { RegionKind } from '../sim/space';

/** What's going on, as far as the music needs to know. */
export interface Mood {
  scene: 'title' | 'play' | 'pause' | 'dead';
  region: RegionKind | null;
  /** 0 when alone, 1 in a fight, up to 1.5 with a great ship in it. */
  fight: number;
  /** How close the front is, 0 to 1. */
  heat: number;
}
type Bed = 'drift' | 'canyon' | 'ice' | 'wreck' | 'dread';
type Beat = 'hunt' | 'steel' | 'pulse' | 'capital';
const BEDS: Record<RegionKind, Bed> = { slate: 'drift', dust: 'canyon', ice: 'ice', yard: 'wreck', canyon: 'canyon', rings: 'drift', plasma: 'ice', void: 'drift' };
/** How many recordings there are of each: `drift1.ogg`, `drift2.ogg` and so on. An hour in one kind of place shouldn't be one piece on repeat. */
const TAKES: Record<Bed | Beat | 'title' | 'dead', number> = { title: 1, dead: 1, drift: 2, canyon: 2, ice: 2, wreck: 2, dread: 2, hunt: 2, steel: 2, pulse: 2, capital: 2 };
const BEATS: Beat[] = ['hunt', 'pulse', 'steel'];

interface Deck { audio: HTMLAudioElement; gain: GainNode; name: string; away: number }

/** Plays one long piece at a time on a layer, folding each into the next so there's never a gap or a cut. */
class Layer {
  private decks: Deck[] = [];
  private readonly last = new Map<string, number>();
  constructor(private readonly ctx: AudioContext, private readonly out: AudioNode, private readonly fold: number) {}

  /** The piece wanted now, or null for silence. `over` is how long the change takes. */
  want(name: string | null, over = this.fold) {
    const now = this.decks.at(-1), t = this.ctx.currentTime;
    this.decks = this.decks.filter((d) => { if (!d.away || t < d.away) return true; d.audio.pause(); d.audio.removeAttribute('src'); d.audio.load(); d.gain.disconnect(); return false; });
    const ending = !!now && !now.away && now.audio.duration - now.audio.currentTime < this.fold;
    if (now && !now.away && now.name === name && !ending) return;
    if (now && !now.away) this.leave(now, name === now.name ? this.fold : over);
    if (name) this.play(name, over);
  }
  private leave(d: Deck, over: number) {
    const t = this.ctx.currentTime;
    d.gain.gain.cancelScheduledValues(t); d.gain.gain.setValueAtTime(d.gain.gain.value, t); d.gain.gain.linearRampToValueAtTime(0, t + over);
    d.away = t + over + 0.1;
  }
  private play(name: string, over: number) {
    const n = TAKES[name as keyof typeof TAKES], take = ((this.last.get(name) ?? Math.floor(Math.random() * n)) + 1) % n;
    this.last.set(name, take);
    const audio = new Audio(`${import.meta.env.BASE_URL}music/${name}${take + 1}.ogg`), gain = this.ctx.createGain(), t = this.ctx.currentTime;
    audio.preload = 'auto';
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(1, t + over);
    this.ctx.createMediaElementSource(audio).connect(gain).connect(this.out);
    this.decks.push({ audio, gain, name, away: 0 });
    void audio.play().catch(() => { /* Missing or blocked: the game goes on without it. */ });
  }
  pause(still: boolean) { for (const d of this.decks) if (still) d.audio.pause(); else if (d.audio.paused && !d.audio.ended) void d.audio.play().catch(() => {}); }
  get playing() { return this.decks.map((d) => d.name); }
}

/**
 * The score. Under everything runs a bed with no beat in it, kept faint and matched to where you are. When a fight
 * starts the bed comes up a little and brighter, and drums come in over it; when it's over they take their time leaving.
 */
export class Score {
  private readonly bedGain: GainNode;
  private readonly beatGain: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly bed: Layer;
  private readonly beat: Layer;
  private heat = 0;
  private hot = false;
  private beatName: Beat = 'hunt';
  private turn = Math.floor(Math.random() * 3);
  /** 0 to 1: how far into a fight the music has got. */
  level = 0;
  private quiet = 0;
  private mourned = 0;

  constructor(private readonly ctx: AudioContext, out: AudioNode) {
    this.bedGain = ctx.createGain(); this.beatGain = ctx.createGain(); this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass'; this.tone.frequency.value = 4200; this.tone.Q.value = 0.4;
    this.bedGain.gain.value = 0.95; this.beatGain.gain.value = 0;
    this.bedGain.connect(this.tone).connect(out); this.beatGain.connect(out);
    this.bed = new Layer(ctx, this.bedGain, 7); this.beat = new Layer(ctx, this.beatGain, 3);
  }

  update(m: Mood, dt: number) {
    const t = this.ctx.currentTime, to = (p: AudioParam, v: number, k: number) => p.setTargetAtTime(v, t, k);
    if (m.scene === 'title') { this.level = 0; this.bed.want('title', 4); this.beat.want(null, 2); to(this.bedGain.gain, 0.85, 0.6); to(this.tone.frequency, 15000, 0.5); return; }
    this.mourned = m.scene === 'dead' ? this.mourned + dt : 0;
    // Once, and then back to where the game begins.
    if (m.scene === 'dead') { this.level = 0; this.bed.want(this.mourned < 17 ? 'dead' : 'title', this.mourned < 17 ? 1.2 : 6); this.beat.want(null, 1.2); to(this.bedGain.gain, 0.9, 0.3); to(this.tone.frequency, 9000, 0.4); return; }
    if (m.scene === 'pause') { to(this.bedGain.gain, 0.6, 0.5); to(this.beatGain.gain, 0, 0.5); to(this.tone.frequency, 900, 0.4); return; }
    // A lull in a fight isn't the end of it.
    this.quiet = m.fight > 0 ? 0 : this.quiet + dt;
    const goal = m.fight > 0 ? m.fight : this.quiet < 5 ? this.level : 0;
    if (this.level < 0.02 && goal > 0) this.beatName = BEATS[this.turn++ % BEATS.length];
    this.level += (goal - this.level) * (1 - Math.exp(-dt * (goal > this.level ? 0.75 : 0.22)));
    if (m.fight > 1.2) this.beatName = 'capital';
    this.heat += (m.heat - this.heat) * (1 - Math.exp(-dt * 0.5));
    // Two thresholds, so hovering at the edge doesn't keep changing the piece.
    this.hot = this.heat > (this.hot ? 0.4 : 0.58);
    const l = this.level;
    this.bed.want(this.hot ? 'dread' : BEDS[m.region ?? 'slate'], 9);
    this.beat.want(l > 0.03 ? this.beatName : null, 3);
    to(this.bedGain.gain, 0.95 + 0.15 * Math.min(1, l) + 0.25 * this.heat, 0.4);
    to(this.beatGain.gain, Math.min(1.15, l) * 0.62, 0.3);
    to(this.tone.frequency, 4200 + 9500 * Math.min(1, l) + 3000 * this.heat, 0.5);
  }
  hold(still: boolean) { this.bed.pause(still); this.beat.pause(still); }
  get playing() { return [...this.bed.playing, ...this.beat.playing]; }
}
