import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { HELM } from '../src/sim/helm';
import { O, OpenWorld, floorOf } from '../src/sim/openWorld';
import { KM, MM, RING_THICK, STAR, Space, ringDensity, ringSpot } from '../src/sim/space';
import type { Input } from '../src/sim/types';

const idle: Input = { dYaw: 0, dPitch: 0, forward: 0, strafe: 0, drift: false, dash: false, tether: false, fire: [false, false, false, false] };
const DT = 1 / 60, M = 3;
const quiet = (seed: number) => { const w = new OpenWorld(seed); Object.assign(w, { hunt: 1e9, nextCapital: 1e9 }); w.cme.next = 1e9; return w; };
/** Light the drive along a direction and fly until it drops out or time runs out. Returns seconds flown. */
function burn(w: OpenWorld, dir: Vector3, most: number, until?: () => boolean) {
  w.face(Math.atan2(-dir.x, -dir.z), Math.asin(dir.y));
  let t = 0, lit = false;
  for (let i = 0; t < most; i++, t += DT) {
    // Hold the front back: this is about the flying.
    w.player.shield = 100; w.radius = 1;
    w.step({ ...idle, travel: i === 1 }, DT);
    for (const e of w.events) if (e.t === 'hurt' && e.cause === 'rock') throw new Error('hit something');
    w.events = [];
    if (w.travel === 'on') lit = true;
    if ((lit && w.travel === 'off') || until?.()) break;
  }
  return t;
}

describe('worlds the size of worlds', () => {
  it('rolls every body at its true size, with rings a hundred thousand km across', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const s = new Space(seed);
      for (const p of s.systemWorlds) {
        const km = p.radius / KM;
        if (p.kind === 'moon') { expect(km).toBeGreaterThanOrEqual(420); expect(km).toBeLessThanOrEqual(2500); }
        else if (p.archetype === 'gasGiant') { expect(km).toBeGreaterThanOrEqual(36000); expect(km).toBeLessThanOrEqual(70000); }
        else if (p.archetype === 'iceGiant') { expect(km).toBeGreaterThanOrEqual(19000); expect(km).toBeLessThanOrEqual(28000); }
        else { expect(km).toBeGreaterThanOrEqual(3000); expect(km).toBeLessThanOrEqual(9000); }
        if (p.ring && p.radius > 15000 * KM) expect((p.ringOut * 2 * p.radius) / KM).toBeGreaterThan(p.archetype === 'gasGiant' ? 140000 : 70000);
      }
      expect(s.systemWorlds.some((p) => p.ring)).toBe(true);
      expect(s.escapeGate.pos.distanceTo(STAR)).toBeGreaterThan(35000 * MM);
    }
  });
  it('makes every run its own: no two seeds share a world, a look, a ring or a way out', () => {
    const sig = new Set<string>(), looks = new Set<string>(), rings = new Set<string>(), routes = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const s = new Space(seed), again = new Space(seed);
      expect(again.systemWorlds.map((p) => [p.pos.toArray(), p.radius, p.look])).toEqual(s.systemWorlds.map((p) => [p.pos.toArray(), p.radius, p.look]));
      expect(again.pockets.map((p) => [p.id, p.pos.toArray(), p.radius])).toEqual(s.pockets.map((p) => [p.id, p.pos.toArray(), p.radius]));
      sig.add(s.systemWorlds.map((p) => `${p.archetype}${Math.round(p.radius / KM)}`).join());
      for (const p of s.systemWorlds) { looks.add(JSON.stringify([p.look.palette, p.look.air, p.look.bands, p.look.at])); if (p.ring) rings.add(JSON.stringify([p.ringIn, p.ringOut, p.look.ringGaps, p.look.ringWaves])); }
      routes.add(s.pockets.map((p) => Math.round(p.pos.length() / MM)).join());
      expect(s.pockets.length).toBeGreaterThan(30);
    }
    const worlds = [...Array(40)].reduce((n, _, i) => n + new Space(i + 1).systemWorlds.length, 0);
    expect(sig.size).toBe(40); expect(routes.size).toBe(40);
    expect(looks.size).toBe(worlds);
    expect(rings.size).toBeGreaterThan(60);
  });
  it('starts every run in high orbit over a world that fills a good part of the sky, with nothing coming through', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = new Space(seed), inner = s.systemWorlds[0], d = inner.pos.length();
      expect(d / inner.radius).toBeGreaterThan(3.1); expect(d / inner.radius).toBeLessThan(5.1);
      // Half-angle on the sky: 11 to 19 degrees.
      expect(Math.asin(inner.radius / d)).toBeGreaterThan(0.19);
      // Its moons never sweep through where you start, at any time in the run.
      for (let t = 0; t < 3600 * 3; t += 40) {
        s.advance(t);
        for (const m of s.systemWorlds) if (m.orbit?.parent === inner) expect(m.pos.length() - m.radius).toBeGreaterThan(3500 * KM);
      }
    }
  });
  it('keeps moons on their rails, clear of every pocket, and leaves nothing lying in open space', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const s = new Space(seed), moons = s.systemWorlds.filter((p) => p.orbit), was = moons.map((m) => m.pos.clone());
      for (let t = 0; t < 3600 * 4; t += 60) {
        s.advance(t);
        for (const m of moons) for (const k of s.pockets) if (k.world === m.orbit!.parent) expect(m.pos.distanceTo(k.pos) - m.radius - k.radius, `${seed} ${k.id}`).toBeGreaterThan(0);
      }
      s.advance(600);
      expect(moons.every((m, i) => m.pos.distanceTo(was[i]) > 100 * KM)).toBe(true);
      // Pockets sit clear of the ground, and sites are found in pockets and nowhere else.
      for (const k of s.pockets) for (const p of s.systemWorlds) if (!p.orbit) expect(k.pos.distanceTo(p.pos) - k.radius * (k.up ? 0 : 1)).toBeGreaterThan(floorOf(p));
      expect(s.sitesNear(new Vector3(0, 60000 * KM, -300000 * KM), O.see * 4).length).toBe(0);
      const route = s.pockets.find((k) => k.kind === 'route')!;
      expect(s.sitesNear(route.pos, O.see * 2).length).toBeGreaterThan(3);
    }
  });
  it('fills the rings with rock where they are thick and none in the gaps, and calls the place by its name', () => {
    let seen = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const s = new Space(seed);
      for (const k of s.pockets.filter((x) => x.kind === 'ring')) {
        const w = k.world!, rel = k.pos.clone().sub(w.pos), radii = rel.length() / w.radius;
        expect(Math.abs(rel.dot(w.axis))).toBeLessThan(1);
        expect(ringSpot(w, k.pos)).toBe(true);
        const rocks = s.ringRocks(k.pos, 1300);
        if (ringDensity(w, radii) > 0.5) { expect(rocks.length).toBeGreaterThan(8); seen++; }
        for (const r of rocks) expect(Math.abs(r.pos.clone().sub(w.pos).dot(w.axis))).toBeLessThanOrEqual(RING_THICK / 2 + 1);
        expect(s.ringRocks(k.pos.clone().addScaledVector(w.axis, 4000), 1300).length).toBe(0);
        const sites = s.sitesNear(k.pos, O.see * 2);
        expect(sites.length).toBeGreaterThan(0);
        for (const x of sites) { expect(x.region).toBe('rings'); expect(Math.abs(x.pos.clone().sub(w.pos).dot(w.axis))).toBeLessThan(RING_THICK); }
      }
      for (const w of s.systemWorlds) if (w.ring) { expect(ringDensity(w, w.ringIn - 0.01)).toBe(0); expect(ringDensity(w, w.ringOut + 0.01)).toBe(0); }
    }
    expect(seen).toBeGreaterThan(5);
  });
});

describe('how long it takes to get anywhere', () => {
  it('cannot cross a ring or a world at fighting speed in less than hours, nor with the drive lit in the ring in less than a quarter of an hour', () => {
    for (let seed = 1; seed <= 12; seed++) for (const w of new Space(seed).systemWorlds) {
      const fight = HELM.speed.full * M;
      if (w.ring) {
        const span = (w.ringOut - w.ringIn) * w.radius * M;
        expect(span / fight / 3600).toBeGreaterThan(w.archetype === 'gasGiant' ? 24 : 3);
        // In the sheet itself the drive is held to a crawl.
        expect(span / (O.travel.ringFloor * O.travel.brake * M) / 3600).toBeGreaterThan(0.25);
      }
      if (w.kind === 'giant') expect((w.radius * 2 * M) / fight / 3600).toBeGreaterThan(6);
    }
  });
  it('skims the length of a ring in minutes, never seconds, and never faster the lower it flies', () => {
    const w = quiet(3), p = w.planets.find((x) => x.ring)!, q = w.planets.find((x) => x.ring)!;
    expect(p).toBe(q);
    const side = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), 0.3).cross(p.axis).normalize(), out = side.clone().cross(p.axis).normalize();
    const times: number[] = [];
    for (const high of [800, 3000]) {
      const v = quiet(3), g = v.planets.find((x) => x.seed === p.seed)!;
      // Start over the inner edge, fly a chord along the ring a thousand km and more above the sheet.
      v.origin.copy(g.pos).addScaledVector(out, g.radius * (g.ringIn + g.ringOut) / 2).addScaledVector(side, -g.radius * 0.9).addScaledVector(g.axis, high * KM);
      v.radius = 1;
      const from = v.origin.clone(), span = g.radius * 1.8;
      const t = burn(v, side, 3600, () => v.abs(v.player.pos, new Vector3()).distanceTo(from) > span);
      expect(v.abs(v.player.pos, new Vector3()).distanceTo(from)).toBeGreaterThan(span * 0.99);
      times.push(t);
    }
    expect(times[0]).toBeGreaterThan(times[1]);
    expect(times[1]).toBeGreaterThan(60);
    expect(times[0]).toBeLessThan(30 * 60);
  });
  it('crosses between worlds in minutes at tens of thousands of km/s, and always arrives: never into the ground', () => {
    for (const seed of [2, 5, 9]) {
      const w = quiet(seed), goal = w.planets.filter((x) => x.kind === 'giant')[1], at = new Vector3();
      w.radius = 1;
      // Out of the start pocket first, so nothing fouls the drive.
      w.origin.set(0, 0, 0).addScaledVector(goal.pos.clone().normalize(), 5000 * KM);
      const far = goal.pos.distanceTo(w.origin);
      let top = 0;
      const t = burn(w, goal.pos.clone().sub(w.origin).normalize(), 1200, () => { top = Math.max(top, w.player.vel.length()); return false; });
      const left = w.abs(w.player.pos, at).distanceTo(goal.pos);
      expect(far / KM).toBeGreaterThan(2e6);
      expect((top * M) / 1000).toBeGreaterThan(20000);
      expect(top).toBeLessThanOrEqual(O.travel.speed * 1.36);
      expect(t).toBeGreaterThan(60); expect(t).toBeLessThan(600);
      // Dropped out just above the top of its air, slow enough to fight.
      expect(left).toBeGreaterThan(floorOf(goal));
      expect(left - floorOf(goal)).toBeLessThan(goal.radius * 0.01);
      expect(w.player.vel.length()).toBeLessThanOrEqual(O.travel.exitSpeed + 1);
    }
  }, 30000);
  it('stops you at the top of a world\'s air however you come at it', () => {
    const w = quiet(4), p = w.planets[0], up = p.pos.clone().normalize().negate();
    w.origin.copy(p.pos).addScaledVector(up, floorOf(p) + 400);
    for (let i = 0; i < 60 * 12; i++) { w.player.vel.copy(up).multiplyScalar(-HELM.speed.full); w.player.shield = 100; w.step(idle, DT); }
    expect(w.abs(w.player.pos, new Vector3()).distanceTo(p.pos)).toBeGreaterThanOrEqual(floorOf(p) - 0.5);
  });
  it('comes on at tens of thousands of km/s from afar and still gives a stop its few minutes', () => {
    const w = quiet(6);
    w.origin.copy(w.star).addScaledVector(w.star.clone().negate().normalize(), w.radius + 800000 * KM);
    expect((w.frontSpeed * M) / 1000).toBeGreaterThan(20000);
    let t = 0;
    for (; w.gap > 30 * KM && t < 3600; t += DT * 4) w.radius += w.frontSpeed * DT * 4;
    expect(t).toBeGreaterThan(4 * 60); expect(t).toBeLessThan(9 * 60);
  });

  it('gives every run its own star: how it breaks up, its fingers, and whether it throws jets', () => {
    const stars = [7, 11, 23, 2024, 31337, 9001, 5150, 123456].map((seed) => new Space(seed).starGenome);
    expect(new Set(stars.map((g) => g.grain.join())).size).toBe(stars.length);
    expect(new Set(stars.map((g) => g.fingers.toFixed(4))).size).toBe(stars.length);
    for (const g of stars) { expect(g.fingerReach).toBeGreaterThan(0.05); expect(g.fingerReach).toBeLessThan(0.13); }
    const jets = stars.filter((g) => g.jet);
    // Some stars throw them and some don't, and no two that do point the same way.
    expect(jets.length).toBeGreaterThan(0); expect(jets.length).toBeLessThan(stars.length);
    expect(new Set(jets.map((g) => g.jet!.axis.join())).size).toBe(jets.length);
    for (const g of jets) expect(Math.hypot(...g.jet!.axis)).toBeCloseTo(1, 5);
    expect(new Space(2024).starGenome).toEqual(new Space(2024).starGenome);
  });
});
