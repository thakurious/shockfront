import type { SectorKind } from './sim/sectors';
import type { EnemyType, HurtCause, SimEvent, WeaponKind } from './sim/types';
import type { World } from './sim/world';
import { noKills } from './records';
import { M_PER_U } from './render/palette';

export interface Mark { t: number; kind: 'sector' | 'region' | 'part' | 'kill' | 'hull' | 'end'; n?: number; name?: string; place?: SectorKind; part?: WeaponKind | 'plate'; enemy?: EnemyType }
export interface RunSummary {
  time: number; score: number; sector: number; place: SectorKind; maxMult: number; maxRisk: number;
  riskTime: number; // seconds spent close enough to the front to be paid for it
  distance: number; topSpeed: number; // metres, metres per second
  kills: Record<EnemyType, number>;
  thrownKills: number; friendlyFire: number;
  parts: Record<WeaponKind | 'plate', number>; totalParts: number;
  cause: HurtCause | null;
  shield: [t: number, shield: number][]; // shield as 0..1
  marks: Mark[];
}

/** The ship's flight recorder: everything the pause and results screens show about a run comes from here. */
export class Recorder {
  data: RunSummary = Recorder.blank();
  private next = 0;
  private step = 0.25;

  static blank(): RunSummary {
    return {
      time: 0, score: 0, sector: 0, place: 'belt', maxMult: 1, maxRisk: 1, riskTime: 0, distance: 0, topSpeed: 0, kills: noKills(), thrownKills: 0, friendlyFire: 0,
      parts: { rail: 0, flak: 0, mine: 0, plate: 0 }, totalParts: 0, cause: null, shield: [], marks: [],
    };
  }

  reset() { this.data = Recorder.blank(); this.next = 0; this.step = 0.25; }

  handle(e: SimEvent, w: World) {
    const d = this.data, t = w.time;
    switch (e.t) {
      case 'sector': d.marks.push({ t, kind: 'sector', n: e.n, place: e.kind }); break;
      case 'rip': if (e.kind !== 'core') { const part = e.kind === 'emitter' ? 'plate' : e.kind; d.parts[part]++; d.totalParts++; d.marks.push({ t, kind: 'part', part }); } break;
      case 'kill':
        d.kills[e.enemy]++;
        if (e.how === 'throw' || e.how === 'bomb') d.thrownKills++;
        if (e.how === 'friendly fire') d.friendlyFire++;
        d.marks.push({ t, kind: 'kill', enemy: e.enemy });
        break;
      case 'hurt': if (e.hull) { d.marks.push({ t, kind: 'hull' }); d.cause = e.cause; } break;
      case 'dead': d.marks.push({ t, kind: 'end' }); break;
    }
  }

  tick(w: World, dt: number) {
    if (w.player.dead) return;
    const d = this.data, speed = w.player.vel.length() * M_PER_U;
    d.time = w.time; d.score = w.score; d.sector = w.sector; d.place = w.kind;
    d.maxMult = Math.max(d.maxMult, w.total);
    d.maxRisk = Math.max(d.maxRisk, w.risk);
    if (w.risk > 1) d.riskTime += dt;
    d.distance += speed * dt;
    d.topSpeed = Math.max(d.topSpeed, speed);
    if (w.time < this.next) return;
    this.next = w.time + this.step;
    d.shield.push([w.time, w.player.shield / 100]);
    // Long runs keep the same number of samples at half the rate.
    if (d.shield.length > 1200) { d.shield = d.shield.filter((_, i) => i % 2 === 0); this.step *= 2; }
  }
}
