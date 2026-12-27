import type { View } from '../render/view';
import { CSS } from '../render/palette';
import { onSettings } from '../settings';
import { SECTORS } from '../sim/sectors';
import type { SimEvent } from '../sim/types';
import type { World } from '../sim/world';
import { h } from '../ui/dom';
import { PART_NAMES } from '../ui/icons';
import { Instruments, PLANS } from './instruments';
import { Marks } from './marks';

/** The whole in-flight display. The game hands it events and the world; it decides what to show. */
export class Hud {
  private readonly marks: Marks;
  private readonly instruments: Instruments;
  private readonly banner = h('div', { class: 'banner', role: 'status' });
  private bannerFor = 0;

  constructor(canvas: HTMLCanvasElement, private readonly root: HTMLElement, ship: keyof typeof PLANS = 'dart') {
    this.instruments = new Instruments(ship);
    this.marks = new Marks(canvas);
    root.prepend(this.instruments.el, this.banner);
    onSettings((s) => { this.instruments.setKeys([s.keys.fire1, s.keys.fire2, s.keys.fire3, s.keys.fire4]); root.style.setProperty('--hud-scale', String(s.hudScale)); });
  }

  resize(w: number, height: number, dpr: number) { this.marks.resize(w, height, dpr); }
  reset() { this.marks.reset(); this.instruments.reset(); this.banner.classList.remove('on'); this.bannerFor = 0; }
  show(on: boolean) { this.root.dataset.on = String(on); if (!on) this.marks.clear(); }

  handle(e: SimEvent, w: World) {
    const { marks } = this;
    switch (e.t) {
      case 'rip': marks.popup(e.pos, `${PART_NAMES[e.kind]} +${e.score}`, CSS.take, 17); marks.hit('crack'); break;
      case 'crack': marks.hit('crack'); break;
      case 'kill': marks.popup(e.pos, `+${e.score}${e.how === 'throw' || e.how === 'bomb' ? ' thrown' : e.how === 'friendly fire' ? ' friendly fire' : ''}`, CSS.bone, e.enemy === 'capital' ? 30 : e.enemy === 'hulk' ? 22 : 15); marks.hit('kill'); break;
      case 'spark': if (e.kind === 'hull') marks.hit('hit'); break;
      case 'hurt': marks.hurt(e.from, e.hull); this.instruments.hurt(e.hull); break;
      case 'equip': this.instruments.install(e.slot); break;
      case 'sector': {
        const s = SECTORS[e.kind];
        this.say(s.name, e.n === 1 ? 'Sector 1. Charge your drive and stay ahead of the front' : `Sector ${e.n}. ${e.mended ? 'Hull section mended' : s.gain}`);
        break;
      }
      case 'driveReady': { const [a, b, c] = w.gates.map((g) => SECTORS[g.to].name); this.say('Drive charged', `The rings are open: ${a}, ${b} or ${c}`); break; }
    }
  }

  private say(title: string, note: string) {
    this.banner.replaceChildren(h('b', {}, title), h('span', {}, note));
    this.banner.classList.remove('on');
    void this.banner.offsetWidth;
    this.banner.classList.add('on');
    this.bannerFor = 2.2;
  }

  frame(w: World, view: View, dt: number, fps: number) {
    this.marks.draw(w, view, dt, view.time);
    this.instruments.update(w, dt, fps);
    if (this.bannerFor > 0 && (this.bannerFor -= dt) <= 0) this.banner.classList.remove('on');
  }
}
