import { settings } from '../settings';
import { weaponMaxAmmo } from '../sim/arsenal';
import type { Slot, WeaponKind, WeaponSpec } from '../sim/types';
import { isHot, mountShots, planMount } from '../sim/weapons';
import type { World } from '../sim/world';
import { M_PER_U } from '../render/palette';
import { T } from '../tuning';
import { keycap } from '../ui/components';
import { fromMarkup, h, int } from '../ui/dom';
import { iconMarkup, PART_NAMES } from '../ui/icons';

/** Writes to the page only when a value has changed. */
class Text {
  private was = '';
  constructor(readonly el: HTMLElement) {}
  set(v: string) { if (v !== this.was) this.el.textContent = this.was = v; }
}
class Data {
  private was: Record<string, string> = {};
  constructor(readonly el: HTMLElement | SVGElement) {}
  set(k: string, v: string) { if (this.was[k] !== v) this.el.dataset[k] = this.was[k] = v; }
  style(k: string, v: string) { if (this.was[k] !== v) this.el.style.setProperty(k, (this.was[k] = v)); }
}

/** What the mounts would do with the weapon you're about to have. */
interface Incoming { kind: WeaponKind; shots: number; spec?: WeaponSpec }

/** One weapon mount: the plate beside the ship plan that says what's bolted there and what state it's in. */
class Mount {
  readonly el: HTMLElement;
  private readonly data: Data;
  private readonly icon = h('span', { class: 'mount-icon' });
  private readonly name = new Text(h('span', { class: 'mount-name' }));
  private readonly note = new Text(h('span', { class: 'mount-note' }));
  private readonly shots = h('span', { class: 'mount-shots' });
  private readonly key = h('span', { class: 'mount-key' });
  private kind: WeaponKind | null = null;
  private pips: HTMLElement[] = [];

  constructor(readonly index: number) {
    this.el = h('div', { class: `mount mount-${index % 2 ? 'right' : 'left'} mount-${index < 2 ? 'inner' : 'outer'}` }, this.icon, h('div', { class: 'mount-body' }, h('div', { class: 'mount-top' }, this.name.el, this.key), this.shots, this.note.el), h('span', { class: 'mount-heat' }));
    this.data = new Data(this.el);
  }
  setKey(code: string) { this.key.replaceChildren(keycap(code)); }

  /** The part arriving: the plate slams in, then the icon draws itself. */
  install() {
    this.el.classList.remove('installed');
    void this.el.offsetWidth;
    this.el.classList.add('installed');
  }

  update(s: Slot | null, incoming: Incoming | null) {
    const kind = s?.kind ?? null, shown = kind ?? incoming?.kind ?? null;
    const max = s?.max ?? (shown ? weaponMaxAmmo(shown, incoming?.spec) : 0);
    if (shown !== this.kind || this.pips.length !== Math.min(12, max)) {
      this.kind = shown;
      this.icon.innerHTML = shown ? iconMarkup(shown) : '';
      this.pips = Array.from({ length: Math.min(12, max) }, () => h('i', {}));
      this.shots.replaceChildren(...this.pips);
      this.data.style('--kind', shown ? `var(--${shown})` : 'transparent');
    }
    const burnt = !!s && s.ammo <= 0, left = s ? s.ammo : 0, gain = incoming ? (s && s.kind === incoming.kind ? Math.min(s.max, left + incoming.shots) : incoming.shots) : 0;
    const pipLeft = max > 12 ? Math.ceil((left / Math.max(1, max)) * 12) : left;
    const pipGain = max > 12 ? Math.ceil((gain / Math.max(1, max)) * 12) : gain;
    this.data.set('state', incoming ? 'incoming' : !s ? 'open' : burnt ? 'burnt' : s.ammo / s.max <= 0.34 ? 'low' : 'ready');
    const tag = s?.spec?.tag ?? incoming?.spec?.tag;
    this.name.set(shown ? (tag ? `${PART_NAMES[shown]} · ${tag}` : PART_NAMES[shown]) : 'Open mount');
    this.pips.forEach((p, i) => { const c = i < pipLeft && s?.kind === shown ? 'full' : i < pipGain ? 'gain' : ''; if (p.className !== c) p.className = c; });
    this.note.set(incoming ? (!s ? `${gain} shots, mounts here` : s.kind === incoming.kind ? `+${gain - left} ${gain - left === 1 ? 'shot' : 'shots'}` : `Throws your spent ${PART_NAMES[s.kind].toLowerCase()} clear`) : burnt ? 'Burnt out. Throw it' : '');
    this.data.style('--heat', String(Math.round((s?.heat ?? 0) * 40) / 40));
    this.data.set('hot', String(!!s && !burnt && isHot(s)));
    this.data.style('--charge', String(Math.round((s?.charge ?? 0) * 50) / 50));
  }
}

const RING = 70;
/** Your ship from above, nose up, with the shield around it. Each is drawn to match the model it stands for. */
const plan = (hull: string) => `
<svg class="plan" viewBox="0 0 160 160" aria-hidden="true">
  <g class="plan-ring" fill="none" stroke-width="5">
    <circle cx="80" cy="80" r="${RING}" class="ring-track"/>
    <path d="M80 150A70 70 0 0 1 80 10" class="ring-lag" pathLength="100"/><path d="M80 150A70 70 0 0 0 80 10" class="ring-lag" pathLength="100"/>
    <path d="M80 150A70 70 0 0 1 80 10" class="ring-now" pathLength="100"/><path d="M80 150A70 70 0 0 0 80 10" class="ring-now" pathLength="100"/>
  </g>${hull}
</svg>`;
export const PLANS = {
  dart: plan(`
  <path d="M68 74 30 100v9l38-4zM92 74l38 26v9l-38-4z" class="plan-wing"/>
  <path d="M29 92v24M131 92v24" class="plan-fin"/>
  <path d="M78 24h4l7 38H71z" class="hull-3"/>
  <path d="M70.5 65h19l2 25h-23z" class="hull-2"/>
  <path d="M68.5 93h23l-2 20h-19z" class="hull-1"/>
  <path d="M77 50h6l1.5 14h-9z" class="plan-canopy"/>
  <path d="M56 92h8v30h-8zM96 92h8v30h-8z" class="plan-engine"/>
  <path d="M56 92h8v30h-8zM96 92h8v30h-8z" class="plan-dash"/>
  <path d="M46 76 30 62H0M114 76l16-14h30M36 104l-14 12H0M124 104l14 12h22" class="plan-leader"/>
  <path d="M46 74h8v8h-8z" class="plan-mount" data-mount="0"/><path d="M106 74h8v8h-8z" class="plan-mount" data-mount="1"/>
  <path d="M34 98h8v8h-8z" class="plan-mount" data-mount="2"/><path d="M118 98h8v8h-8z" class="plan-mount" data-mount="3"/>`),
  hauler: plan(`
  <path d="M49 90 40.6 97v15l8.4 1zM111 90l8.4 7v15l-8.4 1z" class="plan-wing"/>
  <path d="M59 100h5M96 100h5" class="plan-fin"/>
  <path d="M61 29h10v25h18V29h10l6 38H55z" class="hull-3"/>
  <path d="M55 70h50v9l-6 11H61l-6-11z" class="hull-2"/>
  <path d="M63 93h34v15l-5 22H68l-5-22z" class="hull-1"/>
  <path d="M76.5 58h7v7h-7z" class="plan-canopy"/>
  <path d="M49 87h9v39h-9zM102 87h9v39h-9z" class="plan-engine"/>
  <path d="M49 87h9v39h-9zM102 87h9v39h-9z" class="plan-dash"/>
  <path d="M48 66 30 62H0M112 66l18-4h30M34 98l-12 18H0M126 98l12 18h22" class="plan-leader"/>
  <path d="M48 62h8v8h-8z" class="plan-mount" data-mount="0"/><path d="M104 62h8v8h-8z" class="plan-mount" data-mount="1"/>
  <path d="M32 90h8v8h-8z" class="plan-mount" data-mount="2"/><path d="M120 90h8v8h-8z" class="plan-mount" data-mount="3"/>`),
};

/** The strip's scale: from where the front starts to just past the rings. */
const TAIL = T.front.gap, SPAN = TAIL + T.sector.length + 60;
const along = (u: number) => `${(Math.min(1, Math.max(0, (u + TAIL) / SPAN)) * 100).toFixed(2)}%`;

/** The chase, seen from the side: the front coming up behind, you, and the rings you're running for. */
class Chase {
  readonly el: HTMLElement;
  private readonly data: Data;
  private readonly gap = new Text(h('b', {}));
  private readonly risk = new Text(h('span', { class: 'chase-risk' }));
  private readonly drive = new Text(h('b', {}));
  constructor() {
    this.el = h('div', { class: 'chase' },
      h('div', { class: 'chase-track' }, h('i', { class: 'chase-front' }), h('i', { class: 'chase-you' }), h('i', { class: 'chase-rings' }, h('i', {}), h('i', {}), h('i', {}))),
      h('p', { class: 'chase-gap' }, 'Front ', this.gap.el, this.risk.el),
      h('p', { class: 'chase-drive' }, h('i', { class: 'drive-bar' }), h('span', {}, 'Drive '), this.drive.el));
    this.data = new Data(this.el);
  }
  update(w: World) {
    const gap = w.gap;
    this.data.style('--front', along(w.front));
    this.data.style('--you', along(-w.player.pos.z));
    this.data.style('--rings', along(T.sector.length));
    this.data.style('--drive', (Math.floor(w.drive * 100) / 100).toString());
    this.data.set('risk', String(w.risk));
    this.data.set('burning', String(gap < w.burnRange));
    this.data.set('open', String(w.drive >= 1));
    this.gap.set(gap * M_PER_U > 20000 ? `${int(Math.round((gap * M_PER_U) / 1000))} km` : `${int(Math.max(0, Math.round((gap * M_PER_U) / 10) * 10))} m`);
    this.risk.set(w.risk > 1 ? `×${w.risk}` : '');
    this.drive.set(w.drive >= 1 ? 'full' : `${Math.floor(w.drive * 100)}%`);
  }
}

/** The instruments that stay put: ship plan and mounts, sector, chase, score. Reads the simulation, never changes it. */
export class Instruments {
  readonly el: HTMLElement;
  private readonly ship: Data;
  private readonly mounts = [0, 1, 2, 3].map((i) => new Mount(i));
  private readonly chase = new Chase();
  private readonly mountMarks: Data[];
  private readonly shield = new Text(h('b', {}));
  private readonly speed = new Text(h('b', {}));
  private readonly sector = new Text(h('span', { class: 'wave-name' }));
  private readonly place = new Text(h('span', { class: 'wave-note' }));
  private readonly contacts = h('ul', { class: 'contacts' });
  private readonly score = new Text(h('b', { class: 'score' }));
  private readonly mult = new Text(h('span', { class: 'mult-value' }));
  private readonly chain: Data;
  private readonly fps = new Text(h('span', { class: 'fps' }));
  private readonly status: Data;
  private pips = new Map<number, HTMLElement>();
  private lag = 1;
  private shownScore = 0;

  constructor(ship: keyof typeof PLANS = 'dart') {
    const plan = fromMarkup<SVGElement>(PLANS[ship]);
    this.mountMarks = [...plan.querySelectorAll<SVGElement>('[data-mount]')].map((e) => new Data(e));
    const assembly = h('div', { class: 'assembly' },
      h('div', { class: 'bay bay-left' }, h('p', { class: 'reading reading-shield' }, 'Shield ', this.shield.el), this.mounts[0].el, this.mounts[2].el),
      plan as unknown as HTMLElement,
      h('div', { class: 'bay bay-right' }, h('p', { class: 'reading' }, this.speed.el, ' m/s'), this.mounts[1].el, this.mounts[3].el));
    const chain = h('div', { class: 'chain' }, h('span', { class: 'chain-pips' }, h('i', {}), h('i', {}), h('i', {})), this.mult.el, h('span', { class: 'chain-time' }));
    this.ship = new Data(assembly);
    this.chain = new Data(chain);
    const status = h('div', { class: 'status' }, h('div', { class: 'wave-line' }, this.sector.el, this.place.el), this.contacts);
    this.status = new Data(status);
    this.el = h('div', { class: 'instruments' }, status, this.chase.el, h('div', { class: 'tally' }, this.score.el, chain, this.fps.el), assembly);
  }

  setKeys(codes: string[]) { this.mounts.forEach((m, i) => m.setKey(codes[i])); }
  reset() { this.lag = 1; this.shownScore = 0; this.pips.clear(); this.contacts.replaceChildren(); this.mounts.forEach((m) => m.el.classList.remove('installed')); }
  install(slot: number) { this.mounts[slot].install(); }
  hurt(hull: boolean) {
    const el = this.ship.el, c = hull ? 'hit-hull' : 'hit-shield';
    el.classList.remove('hit-hull', 'hit-shield');
    void el.getBoundingClientRect();
    el.classList.add(c);
  }

  update(w: World, dt: number, fps: number) {
    const p = w.player, shield = Math.max(0, p.shield / T.player.shield);
    this.lag = Math.max(shield, this.lag - dt * 0.5);
    this.ship.style('--shield', (shield * 100).toFixed(1));
    this.ship.style('--lag', (this.lag * 100).toFixed(1));
    this.ship.style('--dash', String(Math.round(Math.min(1, 1 - p.dashCd / T.flight.dashCooldown) * 40) / 40));
    this.ship.set('hull', String(p.hull));
    this.ship.set('shield', shield <= 0 ? 'down' : shield < 0.35 ? 'low' : 'up');
    this.shield.set(String(Math.ceil(p.shield)));
    this.speed.set(String(Math.round(p.vel.length() * M_PER_U)));

    // Something on the line, or already torn loose: show where it will go before it gets there.
    const t = w.tether, towed = t.body?.weapon ? { kind: t.body.weapon, shots: mountShots(t.body.weapon, t.body.charge, t.body.spec), spec: t.body.spec }
      : t.module && t.module.kind !== 'plate' && t.module.kind !== 'core' && t.module.kind !== 'emitter' ? { kind: t.module.kind, shots: weaponMaxAmmo(t.module.kind, t.module.spec), spec: t.module.spec } : null;
    const plan = towed && planMount(p.slots, towed.kind);
    this.mounts.forEach((m, i) => {
      const s = p.slots[i];
      m.update(s, plan?.slot === i ? towed : null);
      this.mountMarks[i].style('--kind', s ? (s.ammo > 0 ? `var(--${s.kind})` : 'var(--take)') : 'transparent');
    });

    this.sector.set(`Sector ${w.sector}`);
    this.place.set(w.def.name);
    this.status.set('clear', String(!w.enemies.length));
    this.chase.update(w);
    const seen = new Set<number>();
    for (const e of w.enemies) {
      seen.add(e.id);
      let pip = this.pips.get(e.id);
      if (!pip) {
        pip = h('li', { class: `contact contact-${e.type}`, html: iconMarkup(e.type) });
        this.pips.set(e.id, pip);
        this.contacts.append(pip);
      }
      const on = String(e.state === 'approach' || e.state === 'windup' || e.state === 'ram' || e.railAim > 0);
      if (pip.dataset.attacking !== on) pip.dataset.attacking = on;
    }
    for (const [id, pip] of this.pips) if (!seen.has(id)) { this.pips.delete(id); pip.classList.add('gone'); window.setTimeout(() => pip.remove(), 320); }

    this.shownScore += (w.score - this.shownScore) * (1 - Math.exp(-14 * dt));
    if (w.score < this.shownScore || w.score - this.shownScore < 1) this.shownScore = w.score;
    this.score.set(int(this.shownScore));
    this.mult.set(`×${w.total}`);
    this.chain.set('on', String(w.chain > 0 || w.total !== 1));
    this.chain.set('step', w.mult >= T.score.maxMult ? '3' : String(w.chain % T.score.chainPerMult));
    this.chain.style('--left', (Math.round((w.chainTimer / T.score.chainTime) * 100) / 100).toString());
    this.fps.set(settings.fps ? `${Math.round(fps)} fps` : '');
  }
}
