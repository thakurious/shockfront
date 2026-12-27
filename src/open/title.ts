import { Quaternion, Vector3 } from 'three';
import { OpenWorld } from '../sim/openWorld';
import { KM } from '../sim/space';

/**
 * Where the menus are: a real place in a real run, a few hundred metres off a broken moon with the front closing on it.
 * Nothing moves here but the light, so it's only ever looked at.
 */
export function titleWorld(): OpenWorld {
  const seed = 7, first = new OpenWorld(seed), site = first.space.sitesNear(new Vector3(0, 0, -160 * KM), 420 * KM).filter((s) => s.kind === 'belt' || s.kind === 'canyon').sort((a, b) => a.pos.length() - b.pos.length())[0];
  const out = site.pos.clone().sub(first.star).normalize(), side = new Vector3(0, 1, 0).cross(out).normalize();
  const at = site.pos.clone().addScaledVector(out, site.radius * 0.45).addScaledVector(side, site.radius * 0.2);
  // Flying away from the star, a little across it.
  const quat = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), out.clone().addScaledVector(side, 0.45).normalize());
  const w = OpenWorld.resume({ ...first.save(), at: at.toArray(), quat: quat.toArray(), radius: at.distanceTo(first.star) - 470 * KM, found: [site.id], armed: [site.id] });
  w.helm.throttle = 0.6;
  return w;
}
/** Where the star sits in that picture, and the ship. */
export const TITLE_SHOT = { x: 0.36, y: 0, far: 14, side: 3.4, low: -2.4 };
