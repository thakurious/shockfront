import type { EnemyType, ModuleKind } from '../sim/types';

/** 24 px grid, 1.5 px strokes. Parts are drawn as views of their real models. */
const PATHS = {
  // Side view: two long rails held by three coils, breech at the left.
  rail: '<path d="M2 8.5h5v7H2zM7 10h15M7 14h15"/><path d="M10.5 7.5v9M14.5 7.5v9M18.5 7.5v9"/>',
  // Front view: four barrels in a square block.
  flak: '<path d="M4 4h16v16H4z"/><circle cx="8.8" cy="8.8" r="2.1"/><circle cx="15.2" cy="8.8" r="2.1"/><circle cx="8.8" cy="15.2" r="2.1"/><circle cx="15.2" cy="15.2" r="2.1"/>',
  // The core and the four clamps that hold it.
  mine: '<circle cx="12" cy="12" r="3.6"/><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22"/><path d="M6.2 6.2 8 8M17.8 6.2 16 8M6.2 17.8 8 16M17.8 17.8 16 16"/>',
  rotary: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="7.5" r="1.4"/><circle cx="16" cy="10" r="1.4"/><circle cx="16" cy="14" r="1.4"/><circle cx="12" cy="16.5" r="1.4"/><circle cx="8" cy="14" r="1.4"/><circle cx="8" cy="10" r="1.4"/>',
  swarm: '<path d="M4 5h16v14H4z"/><path d="M8 9h2v2H8zM11 9h2v2h-2zM14 9h2v2h-2zM8 13h2v2H8zM11 13h2v2h-2zM14 13h2v2h-2z"/>',
  lance: '<path d="M2 12h20M4 8l4 4-4 4M11 9h9M11 15h9"/>',
  arc: '<path d="M13 2 5 13h6l-1 9 9-11h-6z"/>',
  mortar: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3"/><path d="M12 2v2.5M12 19.5V22"/>',
  repeater: '<path d="M3 9h14M3 15h14M17 7l4 2-4 2M17 13l4 2-4 2"/>',
  harpoon: '<path d="M3 12h16M15 7l6 5-6 5M7 9l2 3-2 3"/>',
  plate: '<path d="M6 3h12l2 9-2 9H6l-2-9z"/><path d="M8.5 7.5h7M8.5 16.5h7"/>',
  core: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><circle cx="12" cy="12" r="2.6"/>',
  raider: '<path d="M10.5 3h3v6.5l8 3v5.5l-6.5-2L12 20.5 9 16l-6.5 2v-5.5l8-3z"/>',
  interceptor: '<path d="M12 2l2.5 8 7.5-2v5l-7 3.5L12 22l-3-5.5-7-3.5V8l7.5 2z"/>',
  gunship: '<path d="M9 3h6l2 5h4v9h-4l-2 4H9l-2-4H3V8h4z"/><path d="M9 9h6v6H9z"/>',
  hulk: '<path d="M9 2.5h6l2 5v11l-2 3H9l-2-3v-11z"/><path d="M7 8H3v8h4M17 8h4v8h-4M10 7.5h4"/>',
  // The rest of the fleet, all seen from above, bow up.
  lancer: '<path d="M11 1.5h2v11h-2z"/><path d="M9.5 11h5l1 7.5-3.5 3-3.5-3z"/><path d="M9.5 13.5 4 16.5v3l5-1.5M14.5 13.5l5.5 3v3l-5-1.5"/>',
  sapper: '<path d="M8.5 3.5h7l2.5 6-1.5 5h-9L6 9.5z"/><circle cx="12" cy="18.6" r="2.6"/><path d="M12 14.5V16"/>',
  warden: '<path d="M8.5 6h7v12h-7z"/><circle cx="12" cy="12" r="2.2"/><path d="M4 6.5a10.5 10.5 0 0 1 16 0M4 17.5a10.5 10.5 0 0 0 16 0"/>',
  capital: '<path d="M12 1.5 15 7v13l-1.5 2.5h-3L9 20V7z"/><path d="M9 9H6.5v7H9M15 9h2.5v7H15M12 8v2M12 12.5v2M12 17v2"/>',
  // A dish held up on three struts.
  emitter: '<path d="M4 8a10 10 0 0 0 16 0z"/><path d="M12 8V3M8 12.5 6 21h12l-2-8.5"/><circle cx="12" cy="3.4" r="1.4"/>',
  shield: '<path d="M12 3a13 13 0 0 0 7.5 2.5c.6 7-2 12-7.5 15.5-5.5-3.5-8.1-8.5-7.5-15.5A13 13 0 0 0 12 3z"/>',
  mouseLeft: '<path d="M6 10.5V9a6 6 0 0 1 12 0v6a6 6 0 0 1-12 0z"/><path d="M12 3v7.5M6 10.5h12"/><path d="M6.6 10V9a5.4 5.4 0 0 1 4.8-5.4V10z" fill="currentColor" stroke="none"/>',
  mouseRight: '<path d="M6 10.5V9a6 6 0 0 1 12 0v6a6 6 0 0 1-12 0z"/><path d="M12 3v7.5M6 10.5h12"/><path d="M17.4 10V9a5.4 5.4 0 0 0-4.8-5.4V10z" fill="currentColor" stroke="none"/>',
  mouse: '<path d="M6 9a6 6 0 0 1 12 0v6a6 6 0 0 1-12 0z"/><path d="M12 6.5v3"/>',
  prev: '<path d="M14.5 6 8.5 12l6 6"/>',
  next: '<path d="M9.5 6l6 6-6 6"/>',
} as const;

export type IconName = keyof typeof PATHS;
export const iconMarkup = (name: IconName) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;

/** The same drawing for the 2D canvas, as one path per shape. */
const cache = new Map<IconName, Path2D>();
export function iconPath(name: IconName): Path2D {
  let p = cache.get(name);
  if (!p) {
    p = new Path2D();
    for (const m of PATHS[name].matchAll(/ d="([^"]+)"/g)) p.addPath(new Path2D(m[1]));
    for (const m of PATHS[name].matchAll(/cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)) {
      const c = new Path2D();
      c.arc(+m[1], +m[2], +m[3], 0, 7);
      p.addPath(c);
    }
    cache.set(name, p);
  }
  return p;
}

export const PART_NAMES: Record<ModuleKind, string> = {
  rail: 'Railgun', flak: 'Flak cannon', mine: 'Grav mine',
  rotary: 'Rotary cannon', swarm: 'Swarm pod', lance: 'Thermal lance', arc: 'Arc discharger',
  mortar: 'Plasma mortar', repeater: 'Pulse repeater', harpoon: 'Kinetic harpoon',
  plate: 'Armour plate', core: 'Reactor', emitter: 'Shield emitter',
};
export const SHIP_NAMES: Record<EnemyType, [one: string, many: string]> = {
  raider: ['Raider', 'Raiders'], interceptor: ['Interceptor', 'Interceptors'],
  gunship: ['Gunship', 'Gunships'], hulk: ['Hulk', 'Hulks'],
  lancer: ['Lancer', 'Lancers'], sapper: ['Sapper', 'Sappers'],
  warden: ['Warden', 'Wardens'], capital: ['Capital ship', 'Capital ships'],
};
export const plural = (n: number, [one, many]: readonly [string, string]) => `${n} ${n === 1 ? one : many}`;
