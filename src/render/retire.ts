import type { Object3D } from 'three/webgpu';

/**
 * Take something out of the scene for good. The renderer keeps a record for every mesh it has drawn, tied to its material, and
 * ours share materials that live as long as the game: without this, each dead ship and spent shell would stay in memory with its hull.
 */
export function retire(o: Object3D) {
  o.removeFromParent();
  o.traverse((x) => (x as { dispatchEvent(e: { type: string }): void }).dispatchEvent({ type: 'dispose' }));
}
