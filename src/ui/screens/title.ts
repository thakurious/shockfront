import { dayName, readRecords, today } from '../../records';
import { menu } from '../components';
import { fromMarkup, h, int } from '../dom';
import type { Screen } from '../shell';

/** The wordmark, with the front passing through its first O: a curved slice is missing and the edge it came from is lit. */
export function wordmark(): SVGElement {
  // Both edges of the cut belong to circles 1,800 across, so it reads as the rim of something far bigger than the word.
  const word = (extra: string) => `<text x="-4" y="112" textLength="960" lengthAdjust="spacingAndGlyphs" ${extra}>SHOCKFRONT</text>`;
  return fromMarkup<SVGElement>(`
    <svg class="wordmark" viewBox="0 0 960 130" role="img" aria-label="Shockfront">
      <defs>
        <linearGradient id="wm-lit" gradientUnits="userSpaceOnUse" x1="110" x2="232"><stop stop-color="#e8e2d4"/><stop offset=".78" stop-color="#ff8a3d"/><stop offset="1" stop-color="#ffe9cc"/></linearGradient>
        <clipPath id="wm-behind"><circle cx="-668" cy="65" r="900"/></clipPath>
        <mask id="wm-ahead" maskUnits="userSpaceOnUse" x="-10" y="-30" width="1000" height="200"><rect x="-10" y="-30" width="1000" height="200" fill="#fff"/><circle cx="-668" cy="65" r="911" fill="#000"/></mask>
      </defs>
      ${word('fill="url(#wm-lit)" clip-path="url(#wm-behind)"')}${word('fill="#e8e2d4" mask="url(#wm-ahead)" aria-hidden="true"')}
    </svg>`);
}

export interface TitleActions { launch: () => void; daily: () => void; manual: () => void; settings: () => void; records: () => void }

export function titleScreen(go: TitleActions): Screen {
  const list = menu([
    { label: 'Launch', run: go.launch, big: true, first: true, detail: () => { const b = readRecords().best; return b.score ? `Best ${int(b.score)}${b.sector ? `, sector ${b.sector}` : ''}` : ''; } },
    { label: 'Daily battlefield', run: go.daily, detail: () => { const d = readRecords().daily, t = today(); return `${dayName(t)}${d.date === t ? `, your best ${int(d.score)}` : ', not flown yet'}`; } },
    { label: 'Flight manual', run: go.manual },
    { label: 'Records', run: go.records },
    { label: 'Settings', run: go.settings },
  ]);
  const el = h('section', { class: 'title', 'aria-label': 'Main menu' },
    h('header', {}, wordmark() as unknown as HTMLElement, h('p', { class: 'lead' }, 'A star has gone up behind you. Tear the guns off anything in your way and keep running.')),
    list.el,
    h('p', { class: 'needs-mouse' }, 'Shockfront needs a mouse and keyboard.'),
  );
  return { el, open: list.refresh };
}
