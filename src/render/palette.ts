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

export const CSS = {
  player: '#7ff0ff', rail: '#c08bff', flak: '#ffc255', mine: '#6dffb0',
  threat: '#ff5a3c', hot: '#ffb46b', text: '#dfe9ee', dim: 'rgba(223,233,238,.45)',
};
/** Direction of the supernova. It sits behind you when a run starts and is always the same landmark. */
export const STAR_DIR: RGB = [0.2, 0.2, 0.96];
