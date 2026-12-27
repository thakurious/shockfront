/** One colour per meaning, everywhere: weapon colour in the world matches the HUD. Values above 1 glow through bloom. */
export const COL = {
  player: [0.35, 0.95, 1] as const,
  pulse: [0.4, 1.3, 1.6] as const,
  rail: [1.1, 0.5, 1.9] as const,
  flak: [1.9, 1.05, 0.25] as const,
  mine: [0.35, 1.7, 0.8] as const,
  rotary: [1.9, 1.45, 0.55] as const,
  swarm: [1.95, 0.72, 0.32] as const,
  lance: [2.2, 1.4, 0.75] as const,
  arc: [0.55, 1.45, 2.2] as const,
  mortar: [2.2, 0.65, 0.22] as const,
  repeater: [0.72, 1.6, 1.75] as const,
  harpoon: [1.65, 1.35, 0.95] as const,
  threat: [2.2, 0.32, 0.14] as const,
  hot: [2.4, 1.1, 0.4] as const,
  rock: [0.55, 0.45, 0.4] as const,
};
export type RGB = readonly [number, number, number];

/** The interface colours the 2D canvas needs. Same values as src/ui/theme.css; meanings are in DESIGN.md. */
export const CSS = {
  bone: '#e8e2d4', bone2: '#aaa598', ice: '#a6dce8', take: '#ff8a3d', threat: '#ff4534',
  rail: '#b9a4ec', flak: '#f0b750', mine: '#82d8a8',
  rotary: '#e8cb68', swarm: '#ff9058', lance: '#ffd280', arc: '#7ce2ff', mortar: '#ff6e42', repeater: '#8ee6df', harpoon: '#d8c4a0',
  under: 'rgba(5,6,8,.72)',
};
/** Simulation distances are in units; people see metres. */
export const M_PER_U = 3;
/** Direction of the supernova. It sits behind you when a run starts and is always the same landmark. */
export const STAR_DIR: RGB = [0.2, 0.2, 0.96];
