/** One colour per meaning, everywhere: weapon colour in the world matches the HUD. Values above 1 glow through bloom. */
export const COL = {
  player: [0.35, 0.95, 1] as const,
  pulse: [0.4, 1.3, 1.6] as const,
  rail: [1.1, 0.5, 1.9] as const,
  flak: [1.9, 1.05, 0.25] as const,
  mine: [0.35, 1.7, 0.8] as const,
  threat: [2.2, 0.32, 0.14] as const,
  hot: [2.4, 1.1, 0.4] as const,
  rock: [0.55, 0.45, 0.4] as const,
};
export type RGB = readonly [number, number, number];

/** The interface colours the 2D canvas needs. Same values as src/ui/theme.css; meanings are in DESIGN.md. */
export const CSS = {
  bone: '#e8e2d4', bone2: '#aaa598', ice: '#a6dce8', take: '#ff8a3d', threat: '#ff4534',
  rail: '#b9a4ec', flak: '#f0b750', mine: '#82d8a8', under: 'rgba(5,6,8,.72)',
};
/** Simulation distances are in units; people see metres. */
export const M_PER_U = 3;
/** Direction of the supernova. It sits behind you when a run starts and is always the same landmark. */
export const STAR_DIR: RGB = [0.2, 0.2, 0.96];
