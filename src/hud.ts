import { Vector2, Vector3 } from 'three';
import { CSS } from './render/palette';
import type { View } from './render/view';
import { findTetherTarget } from './sim/tether';
import type { Slot } from './sim/types';
import type { World } from './sim/world';
import { WEAPON_NAMES } from './sim/weapons';
import { T } from './tuning';

const s = new Vector2(), v = new Vector3();
const FONT = "'Saira Condensed', sans-serif";

/** Everything you need mid-fight is drawn near the crosshair, so your eyes never leave it. */
export class Hud {
  private readonly g: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private popups: { pos: Vector3; text: string; t: number; col: string; size: number }[] = [];
  private shieldLag = 1;
  private hitMark = 0;

  constructor(private readonly canvas: HTMLCanvasElement) { this.g = canvas.getContext('2d')!; }

  resize(w: number, h: number, dpr: number) {
    this.w = w; this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  popup(pos: Vector3, text: string, col = CSS.text, size = 20) {
    this.popups.push({ pos: pos.clone(), text, t: 0, col, size });
    if (this.popups.length > 14) this.popups.shift();
  }
  hit() { this.hitMark = 1; }
  reset() { this.popups = []; this.shieldLag = 1; }
  clear() { this.g.clearRect(0, 0, this.w, this.h); }

  private text(t: string, x: number, y: number, col: string, size: number, align: CanvasTextAlign = 'center', weight = 700) {
    const { g } = this;
    g.font = `${weight} ${size}px ${FONT}`;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(4,7,10,.75)';
    g.lineJoin = 'round';
    g.strokeText(t, x, y);
    g.fillStyle = col;
    g.fillText(t, x, y);
  }

  private corners(x: number, y: number, r: number, col: string, width = 2) {
    const { g } = this, k = r * 0.45;
    g.strokeStyle = col; g.lineWidth = width;
    g.beginPath();
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      g.moveTo(x + a * r, y + b * (r - k)); g.lineTo(x + a * r, y + b * r); g.lineTo(x + a * (r - k), y + b * r);
    }
    g.stroke();
  }

  draw(w: World, view: View, dt: number, time: number) {
    const { g } = this, p = w.player;
    this.clear();
    if (p.dead) return;
    view.project(v.copy(w.eye).addScaledVector(w.fwd, 400), s, this.w, this.h);
    const cx = s.x, cy = s.y;
    const scale = (d: number, r: number) => (r / (d * Math.tan((view.camera.fov * Math.PI) / 360))) * (this.h / 2);

    // Off-screen enemies: arrows on a ring, brighter while attacking.
    for (const e of w.enemies) {
      if (view.project(e.pos, s, this.w, this.h)) continue;
      const hot = e.state === 'windup' || e.state === 'approach' || e.railAim > 0, big = e.type === 'hulk';
      const R = Math.min(this.w, this.h) * 0.36, x = this.w / 2 + s.x * R, y = this.h / 2 + s.y * R, a = Math.atan2(s.y, s.x), z = big ? 15 : 10;
      g.save();
      g.translate(x, y); g.rotate(a);
      g.globalAlpha = hot ? 0.95 : 0.4;
      g.fillStyle = CSS.threat;
      g.beginPath(); g.moveTo(z, 0); g.lineTo(-z * 0.6, z * 0.75); g.lineTo(-z * 0.2, 0); g.lineTo(-z * 0.6, -z * 0.75); g.fill();
      g.restore();
    }

    // The part your cannon is shooting, with its remaining armour.
    if (w.assist && w.tether.mode !== 'rip') {
      const { module: m, enemy } = w.assist;
      if (view.project(m.world, s, this.w, this.h)) {
        const r = Math.max(13, scale(m.world.distanceTo(view.camera.position), m.radius * 1.3));
        const kind = m.kind === 'core' || m.kind === 'plate' ? CSS.text : CSS[m.kind];
        this.corners(s.x, s.y, r, kind);
        const f = m.kind === 'core' || m.cracked ? enemy.core / enemy.maxCore : m.armor / m.maxArmor;
        g.fillStyle = 'rgba(4,7,10,.6)'; g.fillRect(s.x - r, s.y + r + 6, r * 2, 4);
        g.fillStyle = kind; g.fillRect(s.x - r, s.y + r + 6, r * 2 * Math.max(0, f), 4);
      }
    }

    // What E will grab.
    const t = w.tether;
    if (t.mode === 'idle') {
      const target = findTetherTarget(w);
      if (target && view.project(target.pos, s, this.w, this.h)) {
        const loud = target.kind === 'module' || (target.kind === 'body' && target.body.weapon);
        const weapon = target.kind === 'module' ? target.module.kind : target.kind === 'body' ? target.body.weapon : null;
        const col = weapon && weapon !== 'core' && weapon !== 'plate' ? CSS[weapon] : loud ? CSS.hot : CSS.dim;
        const r = loud ? 24 + Math.sin(time * 12) * 3 : 12;
        g.strokeStyle = col; g.lineWidth = loud ? 3 : 1.5;
        g.beginPath(); g.arc(s.x, s.y, r, 0, 7); g.stroke();
        if (loud) this.text(target.kind === 'module' ? 'E  RIP' : 'E  GRAB', s.x, s.y - r - 16, col, 21);
      }
    } else if (t.mode === 'rip' && view.project(t.tip, s, this.w, this.h)) {
      g.lineWidth = 6; g.strokeStyle = 'rgba(4,7,10,.6)';
      g.beginPath(); g.arc(s.x, s.y, 32, 0, 7); g.stroke();
      g.strokeStyle = CSS.hot;
      g.beginPath(); g.arc(s.x, s.y, 32, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t.strain); g.stroke();
      this.text('PULL AWAY', s.x, s.y - 50, CSS.hot, 21);
    }

    // Crosshair, with a tick when you land a hit.
    this.hitMark = Math.max(0, this.hitMark - dt * 7);
    g.strokeStyle = w.assist ? CSS.threat : CSS.text; g.fillStyle = g.strokeStyle; g.lineWidth = 2;
    g.beginPath(); g.arc(cx, cy, 2.2, 0, 7); g.fill();
    g.globalAlpha = 0.75;
    g.beginPath();
    for (const a of [Math.PI / 6, (Math.PI * 5) / 6, Math.PI * 1.5]) { g.moveTo(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10); g.lineTo(cx + Math.cos(a) * 17, cy + Math.sin(a) * 17); }
    g.stroke();
    g.globalAlpha = 1;
    if (this.hitMark > 0) {
      g.strokeStyle = `rgba(255,255,255,${this.hitMark})`;
      g.beginPath();
      for (const a of [0.785, 2.356, 3.927, 5.498]) { g.moveTo(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8); g.lineTo(cx + Math.cos(a) * 14, cy + Math.sin(a) * 14); }
      g.stroke();
    }

    // Stolen weapons hug the crosshair: left button on the left, right button on the right.
    p.slots.forEach((slot, i) => this.slot(slot, cx, cy, i, time));
    if (p.drifting) {
      g.strokeStyle = p.driftCharge >= 1 ? CSS.player : 'rgba(127,240,255,.5)'; g.lineWidth = 3;
      g.beginPath(); g.arc(cx, cy, 32, Math.PI / 2 - 0.9 * p.driftCharge, Math.PI / 2 + 0.9 * p.driftCharge); g.stroke();
    }

    this.vitals(w, dt, time);

    for (const o of this.popups) {
      o.t += dt;
      if (!view.project(o.pos, s, this.w, this.h)) continue;
      g.globalAlpha = Math.min(1, (1.1 - o.t) * 3);
      if (g.globalAlpha > 0) this.text(o.text, s.x, s.y - 26 - o.t * 34, o.col, o.size * (1 + Math.max(0, 0.15 - o.t) * 3));
      g.globalAlpha = 1;
    }
    this.popups = this.popups.filter((o) => o.t < 1.1);

    const out = p.pos.length() - T.arena.radius;
    if (out > -10) this.text('Leaving the battlefield. Turn back', this.w / 2, this.h * 0.3, CSS.threat, 25);
  }

  private slot(slot: Slot | null, cx: number, cy: number, i: number, time: number) {
    const { g } = this, R = 58, mid = i ? 0 : Math.PI, span = 0.95, dir = i ? -1 : 1;
    if (!slot) {
      g.strokeStyle = 'rgba(223,233,238,.16)'; g.lineWidth = 2;
      g.beginPath(); g.arc(cx, cy, R, mid - span / 2, mid + span / 2); g.stroke();
      return;
    }
    const col = CSS[slot.kind], x = cx + (i ? 1 : -1) * (R + 16), align = i ? 'left' : 'right';
    if (slot.ammo <= 0) {
      const on = Math.sin(time * 16) > -0.2;
      g.strokeStyle = on ? CSS.hot : 'rgba(255,180,107,.3)'; g.lineWidth = 6;
      g.beginPath(); g.arc(cx, cy, R, mid - span / 2, mid + span / 2); g.stroke();
      this.text('CLICK TO THROW', x, cy, on ? CSS.hot : CSS.dim, 19, align);
      return;
    }
    const gap = 0.035, each = span / slot.max;
    for (let k = 0; k < slot.max; k++) {
      // Fill from the bottom on both sides.
      const a = mid + dir * (-span / 2 + each * k);
      g.strokeStyle = k < slot.ammo ? col : 'rgba(223,233,238,.16)'; g.lineWidth = 6;
      g.beginPath();
      const a0 = a + dir * (gap / 2), a1 = a + dir * (each - gap / 2);
      g.arc(cx, cy, R, Math.min(a0, a1), Math.max(a0, a1));
      g.stroke();
    }
    if (slot.charge > 0) {
      g.strokeStyle = '#fff'; g.lineWidth = 3;
      g.beginPath();
      const a1 = mid + dir * (-span / 2 + span * slot.charge), a0 = mid - (dir * span) / 2;
      g.arc(cx, cy, R + 7, Math.min(a0, a1), Math.max(a0, a1)); g.stroke();
    }
    this.text(WEAPON_NAMES[slot.kind], x, cy, col, 18, align);
  }

  private vitals(w: World, dt: number, time: number) {
    const { g } = this, p = w.player, W = Math.min(380, this.w * 0.4), x = this.w / 2 - W / 2, y = this.h - 58;
    const f = p.shield / T.player.shield;
    this.shieldLag = Math.max(f, this.shieldLag - dt * 0.5);
    const empty = f <= 0 && Math.sin(time * 14) > 0;
    g.fillStyle = empty ? 'rgba(255,90,60,.5)' : 'rgba(10,16,22,.6)'; g.fillRect(x, y, W, 12);
    g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(x, y, W * this.shieldLag, 12);
    g.fillStyle = CSS.player; g.fillRect(x, y, W * f, 12);
    const hw = (W - 8) / T.player.hull;
    for (let i = 0; i < T.player.hull; i++) {
      g.fillStyle = i < p.hull ? (p.hull === 1 ? CSS.threat : CSS.text) : 'rgba(10,16,22,.6)';
      g.fillRect(x + i * (hw + 4), y + 17, hw, 6);
    }
    this.text('SHIELD', x - 12, y + 6, CSS.player, 17, 'right', 500);
    this.text('HULL', x - 12, y + 21, CSS.text, 15, 'right', 500);
    const ready = p.dashCd <= 0, d = 1 - p.dashCd / T.flight.dashCooldown;
    this.text('DASH', x + W + 12, y + 6, ready ? CSS.text : CSS.dim, 17, 'left', 500);
    g.fillStyle = 'rgba(10,16,22,.6)'; g.fillRect(x + W + 12, y + 17, 44, 6);
    g.fillStyle = ready ? CSS.text : CSS.dim; g.fillRect(x + W + 12, y + 17, 44 * Math.min(1, d), 6);
  }
}
