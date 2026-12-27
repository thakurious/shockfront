/** One recording, ready to play. Loops carry a little of themselves outside the loop points, so the turn-over is never at an edge. */
export interface Cue { buffer: AudioBuffer; loop: [from: number, to: number] | null }
interface Entry { n: string; o: number; l: number; loop?: number; pad?: number }

/** Every sound effect, in one file built by assets/sound/build.py: a list of names, then the recordings end to end. */
export class Bank {
  private readonly cues = new Map<string, Cue[]>();
  private readonly last = new Map<string, number>();
  private readonly file: Promise<ArrayBuffer | null>;

  constructor(url = `${import.meta.env.BASE_URL}sfx/bank.bin`) {
    // Without its sounds the game still has to run.
    this.file = fetch(url).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.arrayBuffer(); }).catch((e) => { console.warn('No sound effects:', e); return null; });
  }

  async decode(ctx: BaseAudioContext) {
    const file = await this.file;
    if (!file) return;
    const size = new DataView(file).getUint32(0, true), list = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, size))) as Entry[], from = 4 + size;
    // Kept in order, so a cue's variants stay together however long each takes.
    const all = await Promise.all(list.map((e) => ctx.decodeAudioData(file.slice(from + e.o, from + e.o + e.l)).catch(() => null)));
    list.forEach((e, i) => { const buffer = all[i]; if (!buffer) return; const pad = e.pad ?? 0; this.cues.set(e.n, [...(this.cues.get(e.n) ?? []), { buffer, loop: e.loop ? [pad, pad + e.loop] : null }]); });
  }

  /** One of a sound's recordings, never the same one twice running. */
  pick(name: string): Cue | null {
    const all = this.cues.get(name);
    if (!all) return null;
    let i = Math.floor(Math.random() * all.length);
    if (all.length > 1 && i === this.last.get(name)) i = (i + 1) % all.length;
    this.last.set(name, i);
    return all[i];
  }
  get names() { return [...this.cues.keys()]; }
}
