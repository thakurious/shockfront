import { Vector2, Vector3 } from 'three';
import { CSS, M_PER_U } from '../render/palette';
import { HELM } from '../sim/helm';
import type { OpenWorld } from '../sim/openWorld';
import { keyName, settings } from '../settings';
import type { OpenView } from './openView';

const s = new Vector2(), p = new Vector3();
const far = (u: number) => { const m = u * M_PER_U; return m > 9950 ? `${Math.round(m / 1000).toLocaleString('en')} km` : m > 995 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`; };
const fmtTTI = (sec: number) => { const s = Math.max(0, Math.ceil(sec)), m = Math.floor(s / 60), r = s % 60; return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`; };
const KINDS = { wreck: 'Wreck', belt: 'Shattered rock', graveyard: 'Ship graveyard', canyon: 'Cleft', station: 'Dead port' } as const;

/** Marks for places. Quiet on purpose: the nearest few, named only when you look their way. */
export class Nav {
  private readonly g: CanvasRenderingContext2D;
  private w = 1; private h = 1; private dpr = 1;
  private note = ''; private noteFor = 0; private sub = '';

  constructor(private readonly canvas: HTMLCanvasElement) { this.g = canvas.getContext('2d')!; }
  resize(w: number, h: number, dpr: number) { this.w = w; this.h = h; this.dpr = dpr; this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr); }
  clear() { this.g.setTransform(1, 0, 0, 1, 0, 0); this.g.clearRect(0, 0, this.canvas.width, this.canvas.height); }
  say(note: string, sub = '', secs = 3.6) { this.note = note; this.sub = sub; this.noteFor = secs; }

  private text(t: string, x: number, y: number, size: number, col: string, face = 'B612', weight = 700) {
    const { g } = this;
    g.font = `${weight} ${size}px '${face}', sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.strokeStyle = CSS.under; g.lineWidth = 3.5; g.strokeText(t, x, y);
    g.fillStyle = col; g.fillText(t, x, y);
  }

  /** The stick and the throttle, the two things a pilot sets. Quiet until they're off centre or worth changing. */
  private helm(w: OpenWorld, view: OpenView) {
    const { g } = this, W = this.w, H = this.h, h = w.helm, line = (col: string, width: number, path: () => void) => { for (const [c, k] of [[CSS.under, width + 2.5], [col, width]] as const) { g.strokeStyle = c; g.lineWidth = k; g.beginPath(); path(); g.stroke(); } };
    view.project(p.copy(w.eye).addScaledVector(w.fwd, 400), s, W, H);
    const nx = s.x, ny = s.y;
    view.project(p.copy(w.eye).addScaledVector(w.aim, 400), s, W, H);
    const ax = s.x, ay = s.y, far = Math.hypot(ax - nx, ay - ny), pull = Math.hypot(h.stick.x, h.stick.y);
    // In virtual-stick mode, show a subtle reference ring around the nose so you always know where zero is.
    if (!w.controlMode.relative && pull > 0.04) {
      g.globalAlpha = 0.18;
      line(CSS.bone2, 1, () => { g.arc(nx, ny, 48, 0, Math.PI * 2); });
      g.globalAlpha = 1;
    }
    // From the nose to the hand: the longer it is, the harder you're asking the ship to turn.
    if (far > 20) {
      const ux = (ax - nx) / far, uy = (ay - ny) / far;
      g.globalAlpha = 0.22 + 0.45 * pull;
      line(CSS.bone, 1.4, () => { g.moveTo(nx + ux * 12, ny + uy * 12); g.lineTo(ax - ux * 13, ay - uy * 13); });
      g.globalAlpha = 1;
    }
    // Sitting in the ship, the throttle is on the panel in front of you.
    if (view.cockpit) return;
    // Throttle: an upright scale left of centre, with the band where the ship turns best.
    const x = W / 2 - Math.min(250, W * 0.2), top = H / 2 - 92, tall = 150, y = (k: number) => top + tall * (1 - k), now = Math.min(1.12, Math.max(0, w.player.vel.dot(w.fwd) / HELM.speed.full)), sweet = HELM.sweet, inBand = now >= sweet.from && now <= sweet.to;
    g.globalAlpha = 0.85;
    line(CSS.bone2, 1.25, () => { g.moveTo(x, y(0)); g.lineTo(x, y(1)); for (const k of [0, 1]) { g.moveTo(x - 5, y(k)); g.lineTo(x, y(k)); } });
    line(inBand ? CSS.ice : CSS.bone2, inBand ? 4 : 3, () => { g.moveTo(x, y(sweet.from)); g.lineTo(x, y(sweet.to)); });
    // Bar: how fast you're going. Pointer: what you've set.
    line(CSS.bone, 2.5, () => { g.moveTo(x + 5, y(now)); g.lineTo(x + 19, y(now)); });
    const t = y(Math.max(0, h.throttle));
    g.beginPath(); g.moveTo(x - 6, t); g.lineTo(x - 15, t - 5.5); g.lineTo(x - 15, t + 5.5); g.closePath(); g.strokeStyle = CSS.under; g.lineWidth = 3; g.stroke(); g.fillStyle = h.throttle < 0 ? CSS.threat : CSS.bone; g.fill();
    if (h.throttle < 0) this.text('Reverse', x, y(0) + 16, 12, CSS.bone, 'B612', 400);
    g.globalAlpha = 1;
  }

  draw(w: OpenWorld, view: OpenView, dt: number) {
    this.clear();
    const { g } = this, W = this.w, H = this.h;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (w.player.dead) return;
    if (w.travel !== 'on') this.helm(w, view);
    const fighting = w.enemies.length > 0 && w.travel === 'off';
    const list = w.sites.filter((x) => !x.gone && x !== w.place).map((x) => ({ x, d: x.pos.distanceTo(p.copy(w.player.pos).add(w.origin)) })).sort((a, b) => a.d - b.d).slice(0, 7);
    for (const { x, d } of list) {
      if (!view.project(p.copy(x.pos).sub(w.origin), s, W, H)) continue;
      // Behind the low panoramic glare-shield.
      if (view.cockpit && s.y > H * 0.78) continue;
      const off = Math.hypot(s.x - W / 2, s.y - H / 2), look = off < 190;
      const tti = w.siteTTI(x), crit = tti > 0 && tti <= 90;
      g.globalAlpha = (fighting ? 0.35 : 1) * (look || crit ? 1 : 0.58);
      const r = look || crit ? 7 : 5;
      const col = crit ? CSS.take : CSS.bone;
      for (const [c, k] of [[CSS.under, 4], [col, crit ? 2.1 : 1.5]] as const) { g.strokeStyle = c; g.lineWidth = k; g.beginPath(); g.moveTo(s.x, s.y - r); g.lineTo(s.x + r, s.y); g.lineTo(s.x, s.y + r); g.lineTo(s.x - r, s.y); g.closePath(); g.stroke(); }
      if (look && !fighting) {
        this.text(x.visited ? x.name : KINDS[x.kind], s.x, s.y - 22, 14, col);
        const sub = crit ? `${far(d)} · TTI ${fmtTTI(tti)} CRITICAL` : tti < 600 ? `${far(d)} · TTI ${fmtTTI(tti)}` : far(d);
        this.text(sub, s.x, s.y + 20, 13, crit ? CSS.take : CSS.bone2, 'B612', crit ? 700 : 400);
      } else {
        this.text(crit ? `TTI ${fmtTTI(tti)}` : far(d), s.x, s.y + 17, 12, crit ? CSS.take : CSS.bone2, 'B612', crit ? 700 : 400);
      }
      g.globalAlpha = 1;
    }
    // Outer Heliopause Escape Gate landmark waypoint!
    if (!w.escaped && view.project(p.copy(w.space.escapeGate.pos).sub(w.origin), s, W, H) && !(view.cockpit && s.y > H * 0.78)) {
      const gd = w.space.escapeGate.pos.distanceTo(p.copy(w.player.pos).add(w.origin));
      const r = 9;
      g.globalAlpha = fighting ? 0.45 : 0.92;
      for (const [c, k] of [[CSS.under, 4.5], [CSS.ice, 2.2]] as const) { g.strokeStyle = c; g.lineWidth = k; g.beginPath(); g.moveTo(s.x, s.y - r); g.lineTo(s.x + r, s.y); g.lineTo(s.x, s.y + r); g.lineTo(s.x - r, s.y); g.closePath(); g.stroke(); }
      this.text('HELIOPAUSE GATE', s.x, s.y - 20, 13, CSS.ice);
      this.text(far(gd), s.x, s.y + 20, 12, CSS.bone2, 'B612', 400);
      g.globalAlpha = 1;
    }
    if (w.travel === 'spool') this.text(w.jammed ? 'Burn lighting. Their drive is fouling yours' : 'Burn lighting', W / 2, H * 0.3, 18, CSS.ice, 'Saira Variable', 600);
    else if (w.travel === 'on') this.text(`${Math.round((w.player.vel.length() * M_PER_U) / 100) / 10} km/s`, W / 2, H * 0.3, 22, CSS.bone, 'Saira Variable', 600);
    else if (!fighting && !w.place && w.time > 3 && w.time < 11) this.text(`${keyName(settings.keys.behind)}  Look back`, W / 2, H * 0.3, 18, CSS.bone, 'Saira Variable', 600);
    else if (!fighting && !w.place && w.time < 45 && w.time > 11) this.text(`${keyName(settings.keys.travel)}  Travel burn`, W / 2, H * 0.3, 18, CSS.bone, 'Saira Variable', 600);
    // A great ship close by: its name, what's left of its reactor, and the guns it still has.
    const great = w.enemies.find((e) => e.capital && !e.dead);
    if (great && this.noteFor <= 0 && w.travel !== 'on') {
      const wide = 260, x = W / 2 - wide / 2, y = H * 0.13, guns = great.modules.filter((m) => m.kind !== 'core' && m.kind !== 'plate').length, shut = great.modules.filter((m) => m.kind === 'plate' && !m.cracked).length;
      this.text(great.capital!.name, W / 2, y, 17, CSS.bone, 'Saira Variable', 600);
      g.fillStyle = CSS.under; g.fillRect(x - 1, y + 14, wide + 2, 6);
      g.fillStyle = shut ? CSS.bone2 : CSS.take; g.fillRect(x, y + 15, (wide * Math.max(0, great.core)) / great.maxCore, 4);
      this.text(`${shut ? `Reactor behind ${shut} armour ${shut === 1 ? 'door' : 'doors'}` : 'Reactor open'}, ${guns} ${guns === 1 ? 'gun' : 'guns'} left`, W / 2, y + 32, 12, CSS.bone, 'B612', 400);
    }
    if (this.noteFor > 0) {
      this.noteFor -= dt;
      g.globalAlpha = Math.min(1, this.noteFor * 2);
      this.text(this.note, W / 2, H * 0.2, 30, CSS.bone, 'Saira Variable', 600);
      if (this.sub) this.text(this.sub, W / 2, H * 0.2 + 30, 15, CSS.bone, 'B612', 400);
      g.globalAlpha = 1;
    }
  }
}
