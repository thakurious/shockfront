import { Vector2, Vector3 } from 'three';
import { CSS, M_PER_U } from '../render/palette';
import type { View } from '../render/view';
import { keyName, settings } from '../settings';
import { findTetherTarget } from '../sim/tether';
import { SECTORS } from '../sim/sectors';
import type { ModuleKind, Slot } from '../sim/types';
import { isHot } from '../sim/weapons';
import type { World } from '../sim/world';
import { CHASSIS } from '../sim/arsenal';
import { T } from '../tuning';
import { iconPath, PART_NAMES, SHIP_NAMES, type IconName } from '../ui/icons';

const s = new Vector2(), v = new Vector3(), v2 = new Vector3();
const TAU = Math.PI * 2;
const colourOf = (k: ModuleKind) => (k === 'core' || k === 'plate' ? CSS.bone : k === 'emitter' ? CSS.ice : CSS[k]);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ease = (k: number) => 1 - (1 - clamp(k, 0, 1)) ** 3;
const SHORT: Record<string, string> = { Mouse0: 'Left', Mouse2: 'Right' };
const KEYS = (['fire1', 'fire2', 'fire3', 'fire4'] as const).map((a) => (k: typeof settings.keys) => SHORT[k[a]] ?? keyName(k[a]));
const metres = (u: number) => `${Math.round((u * M_PER_U) / 5) * 5} m`;

interface Popup { pos: Vector3; text: string; t: number; col: string; size: number }
interface Hurt { from: Vector3; t: number; hull: boolean }

/** Everything drawn over the world: aim, targets, threats. What you need mid-fight stays within a hand's width of the crosshair. */
export class Marks {
  private readonly g: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private popups: Popup[] = [];
  private hurts: Hurt[] = [];
  private hitMark = 0;
  private hitKind: 'hit' | 'crack' | 'kill' = 'hit';
  private lockId = 0;
  private lockAge = 0;
  /** Boxes already holding text this frame, so labels can step out of each other's way. */
  private taken: [x0: number, y0: number, x1: number, y1: number][] = [];

  constructor(private readonly canvas: HTMLCanvasElement) { this.g = canvas.getContext('2d')!; }

  resize(w: number, h: number, dpr: number) {
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  popup(pos: Vector3, text: string, col = CSS.bone, size = 15) {
    if (!settings.scorePopups) return;
    this.popups.push({ pos: pos.clone(), text, t: 0, col, size });
    if (this.popups.length > 10) this.popups.shift();
  }
  hit(kind: 'hit' | 'crack' | 'kill' = 'hit') {
    const rank = { hit: 1, crack: 2, kill: 3 };
    if (this.hitMark <= 0.15 || rank[kind] >= rank[this.hitKind]) this.hitKind = kind;
    this.hitMark = 1;
  }
  hurt(from: Vector3, hull: boolean) { this.hurts.push({ from: from.clone(), t: 0, hull }); if (this.hurts.length > 5) this.hurts.shift(); }
  reset() { this.popups = []; this.hurts = []; this.lockId = 0; }
  clear() { this.g.setTransform(1, 0, 0, 1, 0, 0); this.g.clearRect(0, 0, this.canvas.width, this.canvas.height); }

  /** Every line gets a dark edge first, so marks survive in front of the star. */
  private stroke(col: string, width: number, path: () => void, under = 3) {
    const { g } = this;
    g.beginPath(); path();
    if (under) { g.strokeStyle = CSS.under; g.lineWidth = width + under; g.stroke(); }
    g.strokeStyle = col; g.lineWidth = width; g.stroke();
  }
  private text(t: string, x: number, y: number, col: string, size: number, align: CanvasTextAlign = 'center', bold = true, face = 'B612') {
    const { g } = this;
    g.font = `${bold ? 700 : 400} ${size}px '${face}', sans-serif`;
    g.textAlign = align; g.textBaseline = 'middle';
    g.lineJoin = 'round'; g.lineWidth = 3.5; g.strokeStyle = CSS.under;
    g.strokeText(t, x, y);
    g.fillStyle = col;
    g.fillText(t, x, y);
  }
  /** Text that must stay legible: if something more important is already there, it moves up (or down) to clear it. */
  private label(t: string, x: number, y: number, col: string, size: number, dir: 1 | -1 = -1) {
    this.g.font = `700 ${size}px 'B612', sans-serif`;
    const w = this.g.measureText(t).width / 2 + 4, hh = size * 0.62;
    for (let i = 0; i < 6; i++) {
      const hit = this.taken.find((b) => x + w > b[0] && x - w < b[2] && y + hh > b[1] && y - hh < b[3]);
      if (!hit) break;
      y = dir < 0 ? hit[1] - hh - 1 : hit[3] + hh + 1;
    }
    this.taken.push([x - w, y - hh, x + w, y + hh]);
    this.text(t, x, y, col, size);
  }
  private icon(name: IconName, x: number, y: number, size: number, col: string) {
    const { g } = this, k = size / 24;
    g.save();
    g.translate(x - size / 2, y - size / 2); g.scale(k, k);
    g.lineCap = 'square'; g.lineJoin = 'miter';
    g.strokeStyle = CSS.under; g.lineWidth = 4.5; g.stroke(iconPath(name));
    g.strokeStyle = col; g.lineWidth = 1.7; g.stroke(iconPath(name));
    g.restore();
  }
  private brackets(x: number, y: number, r: number, col: string, width = 1.75) {
    const k = Math.min(12, r * 0.5), { g } = this;
    this.stroke(col, width, () => {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { g.moveTo(x + a * r, y + b * (r - k)); g.lineTo(x + a * r, y + b * r); g.lineTo(x + a * (r - k), y + b * r); }
    });
  }
  private diamond(x: number, y: number, r: number, col: string, fill: boolean) {
    const { g } = this, path = () => { g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); };
    this.stroke(col, 1.75, path);
    if (fill) { g.fillStyle = col; g.fill(); }
  }

  draw(w: World, view: View, dt: number, time: number) {
    const { g } = this, p = w.player, k = settings.hudScale;
    this.clear();
    if (p.dead) return;
    // Work in HUD units: the whole layer scales with the HUD size setting.
    g.setTransform(this.dpr * k, 0, 0, this.dpr * k, 0, 0);
    const W = this.w / k, H = this.h / k;
    const at = (pos: Vector3) => { const ok = view.project(pos, s, this.w, this.h); if (ok) s.divideScalar(k); return ok; };
    const tan = Math.tan((view.camera.fov * Math.PI) / 360), px = (d: number, r: number) => (r / (d * tan)) * (H / 2);
    at(v.copy(w.eye).addScaledVector(w.fwd, 400));
    const nx = s.x, ny = s.y;
    at(v.copy(w.eye).addScaledVector(w.aim, 400));
    const cx = s.x, cy = s.y;
    // The nose is still on its way: show where it is, so you can feel the ship coming round.
    const lag = Math.hypot(nx - cx, ny - cy);
    if (lag > 9) { g.globalAlpha = Math.min(0.75, lag / 90); this.stroke(CSS.bone, 1.5, () => { g.moveTo(nx - 9, ny); g.lineTo(nx - 3, ny); g.moveTo(nx + 3, ny); g.lineTo(nx + 9, ny); g.moveTo(nx, ny + 3); g.lineTo(nx, ny + 7); }, 2); g.globalAlpha = 1; }
    // The cannon picks targets inside this ring, so the ring is drawn where that really is.
    const R = clamp((Math.tan((T.aim.assistDeg * Math.PI) / 180) / tan) * (H / 2), 52, 84);

    // Most important first: earlier labels keep their place and later ones move.
    this.taken = [[cx - R - 20, cy - 22, cx + R + 20, cy + 22]];
    this.incoming(w, at, cx, cy, R);
    this.warnings(w, cx, cy, R);
    this.threats(w, at, W, H);
    this.behind(w, at, W, H);
    this.target(w, view, at, px, cx, cy, R, dt);
    this.parts(w, at, view, time);
    this.lead(w, at);
    this.rings(w, view, at, cx, cy, W, H);
    this.tether(w, at, cx, cy, R, time);
    this.reticle(w, at, cx, cy, R, dt);
    p.slots.forEach((slot, i) => this.ammo(slot, cx, cy, R, i, time));
    this.damage(w, cx, cy, R, dt);

    for (const o of this.popups) {
      o.t += dt;
      if (o.t >= 1.1 || !at(o.pos)) continue;
      g.globalAlpha = Math.min(1, (1.1 - o.t) * 3);
      this.label(o.text, s.x, s.y - 30 - ease(o.t / 1.1) * 30, o.col, o.size);
      g.globalAlpha = 1;
    }
    this.popups = this.popups.filter((o) => o.t < 1.1);

    if (w.outside(p.pos) > -10) this.text(-p.pos.z > T.sector.length ? 'Nothing out here. Go back to the rings' : 'Leaving the lane. Turn back', W / 2, H * 0.3, CSS.threat, 18);
  }

  /** Off-screen enemies: a triangle at the edge pointing the way to turn. Attackers are solid and carry a distance. */
  private threats(w: World, at: (p: Vector3) => boolean, W: number, H: number) {
    const { g } = this;
    for (const e of w.enemies) {
      if (at(e.pos)) continue;
      const hot = e.state === 'windup' || e.state === 'approach' || e.state === 'ram' || e.railAim > 0, z = e.hull ? 20 : e.type === 'hulk' ? 15 : 10;
      // `s` is a direction here. An ellipse keeps the markers clear of the score and ship plan.
      const x = W / 2 + s.x * W * 0.36, y = H * 0.47 + s.y * H * 0.33, a = Math.atan2(s.y, s.x);
      g.save();
      g.translate(x, y); g.rotate(a);
      this.stroke(hot ? CSS.threat : CSS.bone2, 1.75, () => { g.moveTo(z, 0); g.lineTo(-z * 0.5, z * 0.8); g.lineTo(-z * 0.5, -z * 0.8); g.closePath(); });
      if (hot) { g.fillStyle = CSS.threat; g.fill(); }
      g.restore();
      if (hot) this.text(metres(e.pos.distanceTo(w.player.pos)), x - Math.cos(a) * 38, y - Math.sin(a) * 26, CSS.threat, 12);
    }
  }

  /** Where the front is, once it's close enough to matter and you're not looking at it. */
  private behind(w: World, at: (p: Vector3) => boolean, W: number, H: number) {
    const p = w.player, gap = w.gap, { g } = this;
    // Straight behind you is where it belongs; the strip at the top covers that.
    if (gap > T.front.riskFar + 60 || w.fwd.dot(w.away(p.pos, v2)) > 0.6 || at(v.copy(p.pos).addScaledVector(v2, 60 - gap))) return;
    const a = Math.atan2(s.y, s.x), x = W / 2 + s.x * W * 0.3, y = H * 0.47 + s.y * H * 0.26, col = gap < w.burnRange * 2 ? CSS.threat : CSS.take;
    // The same arc as everywhere else, bulging towards you.
    this.stroke(col, 2 + w.risk, () => { const cx = x + Math.cos(a) * 60, cy = y + Math.sin(a) * 60, b = a + Math.PI, r = 74; g.moveTo(cx + Math.cos(b - 0.5) * r, cy + Math.sin(b - 0.5) * r); g.arc(cx, cy, r, b - 0.5, b + 0.5); });
    this.text(`${Math.max(0, Math.round((gap * M_PER_U) / 10) * 10)} m`, x + Math.cos(a) * 26, y + Math.sin(a) * 18, col, 14);
  }

  /** The three ways out. Names always; what each one costs and pays for the ring you're looking at, or all of them once there's room. */
  private rings(w: World, view: View, at: (p: Vector3) => boolean, cx: number, cy: number, W: number, H: number) {
    const { g } = this, open = w.drive >= 1, seen: { x: number; y: number; r: number; d: number; i: number }[] = [], tan = Math.tan((view.camera.fov * Math.PI) / 360);
    w.gates.forEach((gate, i) => {
      const d = gate.pos.distanceTo(view.camera.position);
      if (at(gate.pos)) seen.push({ x: s.x, y: s.y, r: Math.max(9, (T.sector.gateRadius / (d * tan)) * (H / 2)), d, i });
    });
    if (!seen.length) {
      if (!open) return;
      const near = w.gates.reduce((a, b) => (a.pos.distanceTo(w.player.pos) < b.pos.distanceTo(w.player.pos) ? a : b));
      at(near.pos);
      const a = Math.atan2(s.y, s.x), x = W / 2 + s.x * W * 0.33, y = H * 0.47 + s.y * H * 0.3;
      this.stroke(CSS.ice, 2.5, () => { for (const k of [0, 9]) { const ox = x + Math.cos(a) * k, oy = y + Math.sin(a) * k; g.moveTo(ox + Math.cos(a + 2.4) * 13, oy + Math.sin(a + 2.4) * 13); g.lineTo(ox, oy); g.lineTo(ox + Math.cos(a - 2.4) * 13, oy + Math.sin(a - 2.4) * 13); } });
      this.text(`Rings ${metres(near.pos.distanceTo(w.player.pos))}`, x - Math.cos(a) * 52, y - Math.sin(a) * 26, CSS.ice, 14);
      return;
    }
    const aimed = seen.reduce((a, b) => (Math.hypot(a.x - cx, a.y - cy) < Math.hypot(b.x - cx, b.y - cy) ? a : b)), room = seen.length < 2 || Math.min(...seen.slice(1).map((o, i) => Math.abs(o.x - seen[i].x))) > 270;
    for (const o of seen) {
      const def = SECTORS[w.gates[o.i].to], near = o.d < 520, full = w.gap > w.burnRange && ((room && near) || (o === aimed && (open || near)));
      if (o.r > H * 0.6) continue;
      g.globalAlpha = open ? 1 : 0.6;
      if (o.r < 40) this.stroke(open ? CSS.ice : CSS.bone2, open ? 2 : 1.25, () => { g.moveTo(o.x + o.r, o.y); g.arc(o.x, o.y, o.r, 0, TAU); });
      // Under the ring, unless that would run into the ship plan.
      let y = Math.min(o.y + o.r * 1.45 + 16, H - 250);
      if (Math.abs(o.x - cx) < 150 && Math.abs(y - cy) < 96) { if (!full) continue; y = cy + 112; }
      if (!open && !near) continue;
      const wide = full ? 105 : 48;
      for (const b of this.taken) if (o.x + wide > b[0] && o.x - wide < b[2] && y + (full ? 44 : 8) > b[1] && y - 10 < b[3] && b[1] > cy) y = b[3] + 14;
      this.text(def.name, o.x, y, open ? CSS.ice : CSS.bone, full ? 18 : 14, 'center', true, full ? 'Saira Variable' : 'B612');
      if (full) {
        this.text(def.gain, o.x, y + 20, CSS.bone, 13, 'center', false);
        this.text(def.risk, o.x, y + 37, CSS.bone2, 13, 'center', false);
        if (!open && o === aimed) this.text(`Drive ${Math.floor(w.drive * 100)}%. Needs a full charge`, o.x, y + 56, CSS.bone, 12);
      }
      this.taken.push([o.x - wide, y - 10, o.x + wide, y + (full ? 46 : 8)]);
      g.globalAlpha = 1;
    }
  }

  /** The part your cannon is working on. Brackets close in as the lock settles; its name and range sit in one fixed place under the ring. */
  private target(w: World, view: View, at: (p: Vector3) => boolean, px: (d: number, r: number) => number, cx: number, cy: number, R: number, dt: number) {
    const { g } = this;
    if (!w.assist || w.tether.mode === 'rip') { this.lockId = 0; return; }
    const { module: m, enemy: e } = w.assist;
    if (m.id !== this.lockId) { this.lockId = m.id; this.lockAge = 0; }
    this.lockAge += dt;
    if (!at(m.world)) return;
    const x = s.x, y = s.y, d = m.world.distanceTo(view.camera.position), r = clamp(px(d, m.radius * 1.3), 15, 120), lock = ease(this.lockAge / 0.26);
    const col = m.cracked ? CSS.take : colourOf(m.kind), core = m.kind === 'core' || m.cracked, f = clamp(core ? e.core / e.maxCore : m.armor / m.maxArmor, 0, 1);
    g.globalAlpha = 0.35 + 0.65 * lock;
    this.brackets(x, y, r * (1 + (1 - lock) * 1.3), col);
    // Subtle directional heading chevron on the bracket edge so you read an enemy's turn vector at 150-350 u!
    const spd = e.vel.length();
    if (spd > 10 && at(v.copy(m.world).addScaledVector(e.vel, Math.min(32, spd * 0.45) / spd))) {
      const dx = s.x - x, dy = s.y - y, dl = Math.hypot(dx, dy);
      if (dl > r * 0.65) {
        const ang = Math.atan2(dy, dx), bx = x + (dx / dl) * (r + 8), by = y + (dy / dl) * (r + 8);
        this.stroke(col, 1.8, () => {
          g.moveTo(bx + Math.cos(ang + 2.45) * 7, by + Math.sin(ang + 2.45) * 7);
          g.lineTo(bx + Math.cos(ang) * 4, by + Math.sin(ang) * 4);
          g.lineTo(bx + Math.cos(ang - 2.45) * 7, by + Math.sin(ang - 2.45) * 7);
        }, 2);
      }
    }
    // Armour left, as a bar the width of the brackets, plus a thin hull core bar underneath when targeting an intact mount.
    const bw = Math.max(46, r * 2), by = y + r + 8;
    g.fillStyle = CSS.under; g.fillRect(x - bw / 2 - 1, by - 1, bw + 2, core ? 6 : 10);
    g.fillStyle = col; g.fillRect(x - bw / 2, by, bw * f, 4);
    if (!core) {
      const hullF = clamp(e.core / e.maxCore, 0, 1);
      g.fillStyle = 'rgba(232,226,212,0.22)'; g.fillRect(x - bw / 2, by + 5, bw, 3);
      g.fillStyle = CSS.bone; g.fillRect(x - bw / 2, by + 5, bw * hullF, 3);
    }
    if (lock > 0.6) {
      const name = m.cracked ? `${PART_NAMES[m.kind]}, cracked` : PART_NAMES[m.kind], rest = `${e.capital?.name ?? SHIP_NAMES[e.type][0]}, ${metres(d)}`, ty = cy + R + 20;
      g.font = "700 14px 'B612'";
      const a = g.measureText(name).width;
      g.font = "400 14px 'B612'";
      const half = (a + 12 + g.measureText(rest).width) / 2;
      this.text(name, cx - half, ty, col, 14, 'left');
      this.text(rest, cx - half + a + 12, ty, CSS.bone, 14, 'left', false);
      this.taken.push([cx - half, ty - 9, cx + half, ty + 9]);
    }
    g.globalAlpha = 1;
  }

  /** Small diamonds on every stealable part of the ship you're fighting: hollow while armoured, pulsing solid once cracked. */
  private parts(w: World, at: (p: Vector3) => boolean, view: View, time: number) {
    for (const e of w.enemies) {
      const mine = w.assist?.enemy === e;
      for (const m of e.modules) {
        if (m.kind === 'core' || (mine && w.assist!.module === m && !m.cracked) || (!m.cracked && (!mine || m.kind === 'plate'))) continue;
        if (m.world.distanceTo(view.camera.position) > 350 || !at(m.world)) continue;
        const pulse = m.cracked ? 1.5 * Math.sin(time * 11) : 0;
        this.diamond(s.x, s.y, (m.cracked ? 7 : 5) + pulse, m.cracked ? CSS.take : colourOf(m.kind), m.cracked);
      }
    }
  }

  /** Where to lead your active weapon (flak, mine, or twin autocannons) so shots land cleanly on moving ships. */
  private lead(w: World, at: (p: Vector3) => boolean) {
    const p = w.player;
    // Use the locked module if we have one, otherwise the nearest forward enemy within range so you can lead before locking!
    let targetPos: Vector3 | null = null, targetVel: Vector3 | null = null;
    if (w.assist) {
      targetPos = w.assist.module.world;
      targetVel = w.assist.enemy.vel;
    } else {
      let best = Infinity;
      for (const e of w.enemies) {
        if (e.dead) continue;
        v2.subVectors(e.pos, p.pos);
        const d = v2.length();
        if (d > T.aim.range * 1.25 || d < 8) continue;
        const ang = Math.acos(Math.min(1, v2.dot(w.fwd) / d));
        if (ang < 0.45 && d + ang * 220 < best) { best = d + ang * 220; targetPos = e.pos; targetVel = e.vel; }
      }
    }
    if (!targetPos || !targetVel) return;
    const { g } = this;
    const slot = p.slots.find((x) => x && x.ammo > 0 && x.kind !== 'rail' && x.kind !== 'lance' && x.kind !== 'arc');
    const st = slot ? CHASSIS[slot.kind] : null;
    const speed = st ? st.speed : 410;
    const inherit = slot?.kind === 'flak' ? -1 : slot?.kind === 'mine' ? -0.6 : slot ? -0.8 : 0;
    const d = targetPos.distanceTo(p.pos);
    const maxR = st ? Math.max(st.range, st.speed * st.life) * 1.15 : 340 * 1.15;
    if (d > maxR) return;
    v2.copy(targetVel).addScaledVector(p.vel, inherit).multiplyScalar(d / speed).add(targetPos);
    if (!at(targetPos)) return;
    const x0 = s.x, y0 = s.y;
    if (!at(v2)) return;
    const x = s.x, y = s.y, col = slot ? CSS[slot.kind] : CSS.ice, len = Math.hypot(x - x0, y - y0);
    if (len > 14) this.stroke(col, 1, () => { const f = 7 / len; g.moveTo(x0, y0); g.lineTo(x + (x0 - x) * f, y + (y0 - y) * f); }, 2);
    this.stroke(col, 1.75, () => { g.moveTo(x + 7, y); g.arc(x, y, 7, 0, TAU); });
    g.fillStyle = col; g.beginPath(); g.arc(x, y, 1.7, 0, TAU); g.fill();
  }

  private tether(w: World, at: (p: Vector3) => boolean, cx: number, cy: number, R: number, time: number) {
    const { g } = this, t = w.tether, key = keyName(settings.keys.tether);
    if (t.mode === 'idle') {
      const target = findTetherTarget(w);
      if (!target || !at(target.pos)) return;
      const x = s.x, y = s.y, weapon = target.kind === 'module' ? target.module.kind : target.kind === 'body' ? target.body.weapon : null;
      if (target.kind === 'module' || weapon) {
        const r = 24 + Math.sin(time * 10) * 2.2, name = target.kind === 'module' ? PART_NAMES[target.module.kind] : PART_NAMES[weapon!];
        // Subtle dashed grapple lock-line from reticle edge to rip-able weapon so latch readiness reads instantly.
        const dx = x - cx, dy = y - cy, dl = Math.hypot(dx, dy);
        if (dl > R + r + 10) {
          g.save();
          g.setLineDash([4, 6]);
          this.stroke('rgba(255, 152, 72, 0.55)', 1.5, () => {
            g.moveTo(cx + (dx / dl) * (R + 6), cy + (dy / dl) * (R + 6));
            g.lineTo(x - (dx / dl) * (r + 4), y - (dy / dl) * (r + 4));
          }, 0);
          g.restore();
        }
        this.stroke(CSS.take, 2.5, () => { g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); });
        this.label(`${key}  ${target.kind === 'module' ? 'Rip' : 'Grab'} ${name.toLowerCase()}`, x, y - r - 14, CSS.take, 16);
      } else {
        this.stroke(CSS.bone2, 1.25, () => { g.moveTo(x, y - 9); g.lineTo(x + 9, y); g.lineTo(x, y + 9); g.lineTo(x - 9, y); g.closePath(); });
      }
      return;
    }
    if (t.mode === 'rip' && at(t.tip)) {
      const strain = clamp(t.strain, 0, 1);
      const buzz = strain * strain * 3.0;
      const x = s.x + Math.sin(time * 95) * buzz, y = s.y + Math.cos(time * 83) * buzz;
      const col = strain > 0.85 ? '#fff2d6' : CSS.take;
      g.beginPath(); g.arc(x, y, 36, 0, TAU); g.strokeStyle = CSS.under; g.lineWidth = 9; g.stroke();
      g.beginPath(); g.arc(x, y, 36, -Math.PI / 2, -Math.PI / 2 + TAU * strain); g.strokeStyle = col; g.lineWidth = 5.5; g.stroke();
      if (t.module) this.icon(t.module.kind as IconName, x, y, 26, col);
      this.label(`Pull away  ${Math.round(strain * 100)}%`, x, y - 54, col, 16);
    } else if (t.mode === 'hold' && t.body && at(t.tip)) {
      const full = !!t.body.weapon;
      const x = s.x, y = s.y;
      if (full) this.label('All mounts are full', x, y + 26, CSS.bone, 13, 1);
      this.label(`${key}  Throw`, x, y + (full ? 44 : 28), CSS.take, 15, 1);
    }
  }

  private reticle(w: World, at: (p: Vector3) => boolean, cx: number, cy: number, R: number, dt: number) {
    const { g } = this, p = w.player, on = !!w.assist;
    // Boresight: two bars and a dot, closing up when the cannon has something.
    const gap = on ? 8 : 11;
    this.stroke(CSS.bone, 1.75, () => { g.moveTo(cx - gap - 10, cy); g.lineTo(cx - gap, cy); g.moveTo(cx + gap, cy); g.lineTo(cx + gap + 10, cy); g.moveTo(cx, cy + gap); g.lineTo(cx, cy + gap + 5); });
    g.fillStyle = CSS.under; g.beginPath(); g.arc(cx, cy, 3, 0, TAU); g.fill();
    g.fillStyle = CSS.bone; g.beginPath(); g.arc(cx, cy, 1.7, 0, TAU); g.fill();
    // Top and bottom of the ring the cannon searches. The sides are the ammo arcs.
    g.globalAlpha = 0.55;
    this.stroke(CSS.bone, 1.25, () => { for (const a of [-Math.PI / 2, Math.PI / 2]) { g.moveTo(cx + Math.cos(a - 0.22) * R, cy + Math.sin(a - 0.22) * R); g.arc(cx, cy, R, a - 0.22, a + 0.22); } }, 2);
    g.globalAlpha = 1;

    const decay = this.hitKind === 'hit' ? 6.5 : 3.2;
    this.hitMark = Math.max(0, this.hitMark - dt * decay);
    if (this.hitMark > 0) {
      const k = this.hitMark, punch = 1 + (1 - k) * (this.hitKind === 'kill' ? 0.55 : 0.25);
      const col = this.hitKind === 'kill' ? CSS.threat : this.hitKind === 'crack' ? CSS.take : '#ffffff';
      const inner = (this.hitKind === 'hit' ? 12 : 14) * punch, outer = (this.hitKind === 'kill' ? 28 : this.hitKind === 'crack' ? 25 : 21) * punch;
      g.globalAlpha = Math.min(1, k * 1.4);
      this.stroke(col, this.hitKind === 'hit' ? 2.2 : 3.0, () => {
        for (const a of [0.785, 2.356, 3.927, 5.498]) {
          g.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
          g.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
        }
      });
      // Expanding micro-ring on crack/kill so module breaks & kills feel razor-sharp!
      if (this.hitKind !== 'hit') {
        const rr = 18 + (1 - k) * (this.hitKind === 'kill' ? 28 : 20);
        this.stroke(col, 1.8, () => { g.moveTo(cx + rr, cy); g.arc(cx, cy, rr, 0, TAU); }, 2);
      }
      g.globalAlpha = 1;
    }

    // Flight path: where you are actually going, which while drifting is not where you're looking.
    const speed = p.vel.length();
    if (speed > 12 && p.dashTime <= 0) {
      const ahead = at(v.copy(w.eye).addScaledVector(p.vel, 400 / speed));
      let x = s.x, y = s.y;
      if (!ahead) { x = cx + s.x * R * 2.1; y = cy + s.y * R * 2.1; }
      const off = Math.hypot(x - cx, y - cy);
      if (off > 16 || p.drifting) {
        g.globalAlpha = p.drifting ? 1 : 0.6;
        if (p.drifting && off > R) {
          const ux = (x - cx) / off, uy = (y - cy) / off;
          g.setLineDash([2, 7]);
          this.stroke(CSS.ice, 1.5, () => { g.moveTo(cx + ux * 26, cy + uy * 26); g.lineTo(x - ux * 14, y - uy * 14); }, 0);
          g.setLineDash([]);
        }
        if (ahead) this.stroke(CSS.ice, 1.75, () => { g.moveTo(x + 6, y); g.arc(x, y, 6, 0, TAU); g.moveTo(x - 6, y); g.lineTo(x - 15, y); g.moveTo(x + 6, y); g.lineTo(x + 15, y); g.moveTo(x, y - 6); g.lineTo(x, y - 12); });
        else this.stroke(CSS.ice, 2, () => { const a = Math.atan2(s.y, s.x); g.moveTo(x + Math.cos(a - 2.4) * 11, y + Math.sin(a - 2.4) * 11); g.lineTo(x, y); g.lineTo(x + Math.cos(a + 2.4) * 11, y + Math.sin(a + 2.4) * 11); });
        g.globalAlpha = 1;
      }
    }
    if (p.drifting) {
      const span = 0.62 * p.driftCharge, full = p.driftCharge >= 1;
      this.stroke(CSS.ice, full ? 5 : 3, () => g.arc(cx, cy, R - 9, Math.PI / 2 - span, Math.PI / 2 + span));
    }
  }

  private warnings(w: World, cx: number, cy: number, R: number) {
    const p = w.player;
    if ('sheltered' in w && (w as unknown as { sheltered: boolean }).sheltered && w.gap < 15000) {
      this.label('Sheltered in planet umbra', cx, cy + R + 42, CSS.ice, 14, 1);
    } else if (w.gap < w.burnRange) this.label(w.gap < 0 ? 'Inside the front. Get out' : 'Burning. Get ahead of the front', cx, cy + R + 42, CSS.threat, 18, 1);
    const down = p.shield <= 0, last = p.hull === 1 && p.shield < 35;
    if (down || last) this.label(down && last ? 'Shield down. Last hull section' : down ? 'Shield down' : 'Last hull section', cx, cy + R + 42, CSS.threat, 15, 1);
  }

  /** Shots left, hugging the crosshair: inner mounts on the ring, outer mounts outside them, filling from the bottom. */
  private ammo(slot: Slot | null, cx: number, cy: number, ring: number, i: number, time: number) {
    const right = i % 2 === 1, outer = i > 1, R = ring + (outer ? 15 : 0), thick = outer ? 4 : 5;
    if (outer && !slot) return;
    const { g } = this, mid = right ? 0 : Math.PI, span = outer ? 0.84 : 1.0, dir = right ? -1 : 1, side = right ? 1 : -1;
    const arc = (a0: number, a1: number, r: number) => g.arc(cx, cy, r, Math.min(a0, a1), Math.max(a0, a1));
    if (!slot) {
      g.globalAlpha = 0.3;
      this.stroke(CSS.bone, 1.25, () => arc(mid - span / 2, mid + span / 2, R), 2);
      g.globalAlpha = 1;
      return;
    }
    if (slot.ammo <= 0) {
      const on = Math.sin(time * 14) > -0.3;
      this.stroke(on ? CSS.take : 'rgba(255,138,61,.35)', thick, () => arc(mid - span / 2, mid + span / 2, R));
      this.text(`${KEYS[i](settings.keys)} Throw`, cx + side * (ring + 30), cy + (outer ? 11 : -11), CSS.take, 14, right ? 'left' : 'right');
      return;
    }
    const col = isHot(slot) ? CSS.take : CSS[slot.kind], gap = 0.045, each = span / slot.max;
    this.stroke('rgba(232,226,212,.22)', thick, () => { for (let n = slot.ammo; n < slot.max; n++) { const a = mid + dir * (-span / 2 + each * n); g.moveTo(cx + Math.cos(Math.min(a + dir * (gap / 2), a + dir * (each - gap / 2))) * R, cy + Math.sin(Math.min(a + dir * (gap / 2), a + dir * (each - gap / 2))) * R); arc(a + dir * (gap / 2), a + dir * (each - gap / 2), R); } }, 2);
    this.stroke(col, thick, () => { for (let n = 0; n < slot.ammo; n++) { const a = mid + dir * (-span / 2 + each * n), a0 = Math.min(a + dir * (gap / 2), a + dir * (each - gap / 2)); g.moveTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R); arc(a + dir * (gap / 2), a + dir * (each - gap / 2), R); } });
    if (slot.charge > 0) this.stroke(slot.charge >= 1 ? '#fff' : CSS.rail, 3, () => arc(mid - (dir * span) / 2, mid + dir * (-span / 2 + span * slot.charge), R + 7));
  }

  /** A Hulk's railgun is the one shot you must dodge, so its warning sits right above the crosshair. */
  private incoming(w: World, at: (p: Vector3) => boolean, cx: number, cy: number, R: number) {
    const { g } = this;
    const e = w.enemies.reduce<(typeof w.enemies)[number] | null>((b, x) => (x.railAim > (b?.railAim ?? 0) ? x : b), null);
    if (!e) return;
    const lead = e.aimTime - e.lockTime, locked = e.railAim > lead, y = cy - R - 34, f = clamp(e.railAim / lead, 0, 1), half = 58;
    this.label(locked ? 'Locked. Dash!' : e.capital ? 'Main gun on you' : 'Railgun aiming at you', cx, y, CSS.threat, locked ? 20 : 15);
    if (!locked) {
      // Closes from both ends to the middle, and fires shortly after they meet.
      this.stroke(CSS.threat, 2.5, () => { g.moveTo(cx - half, y + 14); g.lineTo(cx - half * (1 - f), y + 14); g.moveTo(cx + half, y + 14); g.lineTo(cx + half * (1 - f), y + 14); });
    }
    if (w.assist?.enemy !== e && at(e.pos)) this.brackets(s.x, s.y, locked ? 30 : 38, CSS.threat, locked ? 3 : 1.75);
  }

  /** Arcs outside the ammo pointing at whatever just hit you. */
  private damage(w: World, cx: number, cy: number, R: number, dt: number) {
    const { g } = this;
    for (const o of this.hurts) {
      o.t += dt;
      const life = o.hull ? 1.6 : 0.9, f = 1 - o.t / life;
      if (f <= 0) continue;
      v.subVectors(o.from, w.player.pos);
      const a = Math.atan2(-v.dot(w.up), v.dot(w.right)), half = o.hull ? 0.55 : 0.36, r = R + 56 + (1 - f) * 8;
      g.globalAlpha = Math.min(1, f * 1.8);
      this.stroke(o.hull ? CSS.threat : CSS.ice, o.hull ? 8 : 5, () => { g.moveTo(cx + Math.cos(a - half) * r, cy + Math.sin(a - half) * r); g.arc(cx, cy, r, a - half, a + half); });
      g.globalAlpha = 1;
    }
    this.hurts = this.hurts.filter((o) => o.t < 1.6);
  }
}
