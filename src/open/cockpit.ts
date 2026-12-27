import * as THREE from 'three/webgpu';
import { Fn, abs, atan, cameraPosition, dot, float, length, max, normalize, positionWorld, smoothstep, texture, texture3D, uniform, uv, vec2, vec3 } from 'three/tsl';
import { CSS, M_PER_U } from '../render/palette';
import { keyName, settings } from '../settings';
import { HELM } from '../sim/helm';
import type { OpenWorld } from '../sim/openWorld';
import { isHot } from '../sim/weapons';
import { T } from '../tuning';
import { iconPath, PART_NAMES } from '../ui/icons';
import type { Assets } from './assets';
import { partMaterial } from './surface';

/** Where the screens sit, in metres from the pilot's eye: right, forward, up, then size. The model is cut to the same numbers. */
const SCREENS = [[-0.44, 0.79, -0.372, 0.336, 0.21], [0, 0.88, -0.392, 0.352, 0.22], [0.44, 0.79, -0.372, 0.336, 0.21]] as const;
const W = 640, H = 400;
const v = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
const SHORT: Record<string, string> = { Mouse0: 'Left', Mouse2: 'Right' };
const FIRE = ['fire1', 'fire2', 'fire3', 'fire4'] as const;

/**
 * The inside of the ship. It's its own small scene in metres, drawn over the finished picture with its own camera, so
 * nothing outside can poke through the glass. The star lights it through the same window you look out of.
 */
export class Cockpit {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.02, 12);
  private readonly root = new THREE.Group();
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  private readonly fill = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  private readonly blast = new THREE.PointLight(0xffa060, 0, 8, 1.6);
  private readonly stick: THREE.Mesh;
  private readonly lever: THREE.Mesh;
  private readonly g: CanvasRenderingContext2D;
  private readonly face: THREE.CanvasTexture;
  private readonly power = uniform(1);
  private readonly sunAt = uniform(new THREE.Vector3(0, 0, 1));
  private readonly glare = uniform(new THREE.Vector3());
  private readonly broken = uniform(0);
  private readonly tilt = { x: 0, y: 0 };
  private next = 0;
  private flicker = 0;

  constructor(a: Assets, noise: THREE.Storage3DTexture, env: THREE.Texture) {
    const { scene, root, sun } = this, mat = partMaterial(noise, a.metal, 0.42, 2.2, 0.4);
    mat.envMapIntensity = 0.7;
    const mesh = (g: THREE.BufferGeometry) => { const m = new THREE.Mesh(g, mat); m.userData = { heat: 0, flash: 0 }; m.castShadow = m.receiveShadow = true; m.frustumCulled = false; root.add(m); return m; };
    mesh(a.cabin.cockpit);
    this.stick = mesh(a.cabin.stick); this.stick.position.set(0.7, -0.42, -0.55);
    this.lever = mesh(a.cabin.lever); this.lever.position.set(-0.7, -0.47, -0.5);

    const canvas = document.createElement('canvas');
    canvas.width = W * 3; canvas.height = H;
    this.g = canvas.getContext('2d')!;
    this.face = new THREE.CanvasTexture(canvas);
    this.face.colorSpace = THREE.SRGBColorSpace; this.face.anisotropy = 8;
    this.face.generateMipmaps = false; this.face.minFilter = THREE.LinearFilter;
    const glass = new THREE.MeshStandardNodeMaterial({ color: 0x030404, roughness: 0.95, metalness: 0 });
    glass.envMapIntensity = 0.12;
    // Lines a hair apart, as on a real panel; too fine to see as a pattern, enough to look lit from inside.
    glass.emissiveNode = texture(this.face).xyz.pow(1.15).mul(this.power).mul(1.15).add(vec3(0.0025, 0.004, 0.005).mul(this.power));
    SCREENS.forEach(([x, y, z, w, h], i) => {
      const g = new THREE.PlaneGeometry(w, h), t = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < t.count; k++) t.setX(k, (t.getX(k) + i) / 3);
      const m = new THREE.Mesh(g, glass);
      m.position.set(x, z, -y);
      m.quaternion.setFromEuler(e.set(Math.atan2(z, Math.hypot(x, y)), -Math.atan2(x, y), 0, 'YXZ'));
      m.receiveShadow = true;
      root.add(m);
    });
    root.add(this.window(noise));

    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5, near: 0.2, far: 7 });
    sun.shadow.bias = -0.002; sun.shadow.normalBias = 0.008;
    // What the screens throw back on whoever is reading them.
    const spill = new THREE.PointLight(0x9fc4cc, 0.05, 1.6, 2);
    spill.position.set(0, -0.2, -0.45);
    root.add(spill);
    scene.add(root, sun, sun.target, this.fill, this.blast);
    scene.environment = env;
  }

  /** The canopy: clean until light rakes across it, and cracked where the hull has been hit. */
  private window(noise: THREE.Storage3DTexture) {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide });
    m.colorNode = Fn(() => {
      const d = normalize(positionWorld.sub(cameraPosition)).toVar(), at = uv().mul(vec2(9, 5)).toVar();
      const a = texture3D(noise, vec3(at.mul(0.9), 0.3), 0), b = texture3D(noise, vec3(at.x.mul(0.35).add(at.y.mul(0.2)), at.y.mul(3.1), 0.7), 0), c = texture3D(noise, vec3(at.mul(5.3), 0.1), 0);
      const scratch = b.z.pow(16).mul(0.1).add(c.z.pow(20).mul(0.07)), haze = a.x.mul(a.y).mul(0.05);
      const toward = max(0, dot(d, this.sunAt)), rake = toward.pow(5).mul(0.9).add(0.003);
      const light = this.glare.mul(scratch.add(haze)).mul(rake).toVar();
      // Two impacts: lines running out from a point, and broken rings joining them.
      [[5.95, 2.78, 1], [7.75, 2.62, 2]].forEach(([x, y, n]) => {
        const p = at.sub(vec2(x, y)).toVar(), r = length(p).toVar(), turn = atan(p.y, p.x).toVar();
        const wob = texture3D(noise, vec3(p.mul(0.35), float(n * 0.31)), 0).xy.sub(0.5), ray = abs(turn.mul(1.9).add(wob.x.mul(1.1)).add(r.mul(0.35)).fract().sub(0.5));
        const ray2 = abs(turn.mul(3.7).add(wob.y.mul(1.5)).fract().sub(0.5));
        const line = smoothstep(float(0.018).div(r.add(0.12)), 0, ray).mul(smoothstep(0.85, 0.2, r.add(wob.x))), fine = smoothstep(float(0.02).div(r.add(0.15)), 0, ray2).mul(smoothstep(0.55, 0.2, r));
        const ring = smoothstep(0.03, 0, abs(r.mul(3.4).add(wob.y.mul(1.4)).fract().sub(0.5)).mul(r.add(0.3))).mul(smoothstep(0.62, 0.2, r)).mul(smoothstep(0.42, 0.6, texture3D(noise, vec3(turn.mul(0.6), r, 0.5), 0).x));
        const star = smoothstep(0.07, 0.0, r).mul(0.8);
        light.addAssign(this.glare.mul(0.05).add(vec3(0.05, 0.055, 0.06)).mul(line.add(fine.mul(0.7)).add(ring.mul(0.6)).add(star)).mul(toward.pow(3).mul(4).add(0.32)).mul(smoothstep(n - 0.5, n, this.broken)));
      });
      return light;
    })();
    const g = new THREE.Mesh(new THREE.SphereGeometry(1.95, 48, 32), m);
    g.frustumCulled = false; g.renderOrder = 5;
    return g;
  }

  /** `look` is where the pilot's head is: turned from the nose, and pushed about, in metres. */
  update(w: OpenWorld, main: THREE.PerspectiveCamera, ship: THREE.Quaternion, head: THREE.Vector3, sunDir: THREE.Vector3, sun: THREE.DirectionalLight, amb: THREE.HemisphereLight, envK: number, flash: number, dt: number) {
    const { camera: c, root } = this, h = w.helm;
    // Tipped up a touch, so the panels are in view without looking down.
    root.quaternion.copy(ship).multiply(q.setFromAxisAngle(v.set(1, 0, 0), 0.05));
    c.position.copy(head).applyQuaternion(ship);
    c.quaternion.copy(main.quaternion);
    c.fov = main.fov; c.aspect = main.aspect; c.updateProjectionMatrix(); c.updateMatrixWorld();
    this.sunAt.value.copy(sunDir);
    this.sun.position.copy(sunDir).multiplyScalar(3.4);
    this.sun.color.copy(sun.color); this.sun.intensity = sun.intensity * 0.62;
    this.glare.value.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity * 0.17);
    this.fill.position.copy(amb.position); this.fill.color.copy(amb.color); this.fill.groundColor.copy(amb.groundColor); this.fill.intensity = amb.intensity * 1.3 + 0.12;
    this.scene.environmentIntensity = envK;
    this.blast.position.copy(v.set(0, 0.5, -1.4).applyQuaternion(ship));
    this.blast.intensity = flash;

    // Hands on the controls: they show what you're really asking for.
    const ease = 1 - Math.exp(-22 * dt);
    this.tilt.x += (h.stick.x - this.tilt.x) * ease; this.tilt.y += (h.stick.y - this.tilt.y) * ease;
    this.stick.rotation.set(this.tilt.y * 0.3, 0, -this.tilt.x * 0.34);
    this.lever.rotation.x = 0.42 - h.throttle * 0.85;

    const hull = w.player.hull;
    this.broken.value = Math.max(0, T.player.hull - hull);
    this.flicker = Math.max(0, this.flicker - dt);
    this.power.value = this.flicker > 0 ? 0.25 + 0.75 * Number(Math.sin(this.flicker * 90) > 0) : 1;
    if ((this.next -= dt) <= 0) { this.next = 1 / 20; this.draw(w); this.face.needsUpdate = true; }
  }
  /** Something got through to the hull. */
  hit(hull: boolean) { this.flicker = hull ? 0.7 : 0.12; }

  // ---- Screens ----

  private text(t: string, x: number, y: number, size: number, col: string = CSS.bone, align: CanvasTextAlign = 'left', face = 'B612', weight = 700) {
    const { g } = this;
    g.font = `${weight} ${size}px '${face}', sans-serif`; g.textAlign = align; g.textBaseline = 'alphabetic'; g.fillStyle = col; g.fillText(t, x, y);
  }

  private draw(w: OpenWorld) {
    const { g } = this;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#000'; g.fillRect(0, 0, W * 3, H);
    g.lineJoin = 'round'; g.lineCap = 'butt';
    this.guns(w); g.setTransform(1, 0, 0, 1, W, 0); this.scanner(w); g.setTransform(1, 0, 0, 1, W * 2, 0); this.ship(w);
  }

  /** Laid out like the mounts on the hull: inner pair on top, outer pair below. */
  private guns(w: OpenWorld) {
    const { g } = this, bw = 292, bh = 172;
    w.player.slots.forEach((s, i) => {
      const x = 20 + (i % 2) * (bw + 16), y = 20 + (i >> 1) * (bh + 16), key = settings.keys[FIRE[i]], out = !!s && s.ammo <= 0, hot = !!s && !out && isHot(s), col = !s ? CSS.bone2 : out ? CSS.take : CSS[s.kind];
      g.strokeStyle = s ? col : 'rgb(232 226 212 / .28)'; g.lineWidth = s ? 3 : 2; g.strokeRect(x, y, bw, bh);
      this.text(SHORT[key] ?? keyName(key), x + bw - 14, y + 34, 24, CSS.bone2, 'right', 'B612', 400);
      if (!s) { this.text('Open mount', x + 16, y + 98, 27, CSS.bone2, 'left', 'B612', 400); return; }
      g.save(); g.translate(x + 14, y + 12); g.scale(1.9, 1.9); g.strokeStyle = col; g.lineWidth = 1.5; g.stroke(iconPath(s.kind)); g.restore();
      this.text(PART_NAMES[s.kind], x + 16, y + 98, 28, CSS.bone);
      if (out) this.text('Burnt out. Throw it', x + 16, y + 136, 23, CSS.take);
      else {
        const n = s.max, pw = Math.min(26, (bw - 32) / n - 5);
        for (let k = 0; k < n; k++) { g.fillStyle = k < s.ammo ? col : 'rgb(232 226 212 / .16)'; g.fillRect(x + 16 + k * (pw + 5), y + 116, pw, 16); }
      }
      g.fillStyle = 'rgb(232 226 212 / .16)'; g.fillRect(x + 16, y + bh - 20, bw - 32, 6);
      g.fillStyle = hot ? CSS.take : CSS.bone2; g.fillRect(x + 16, y + bh - 20, (bw - 32) * Math.min(1, s.heat), 6);
    });
  }

  /** Who and what is around you, seen from behind and above. A stalk says how far over or under your level it is. */
  private scanner(w: OpenWorld) {
    const { g } = this, cx = W / 2, cy = 208, rx = 262, ry = 122, inv = q.copy(w.helm.quat).invert(), far = 1500;
    const place = (p: THREE.Vector3) => { v.copy(p).applyQuaternion(inv); const d = v.length(), k = Math.min(1, Math.log1p(d / 60) / Math.log1p(far / 60)) / (d || 1); return { x: cx + v.x * k * rx, y: cy + v.z * k * ry, up: v.y * k * ry * 0.95, d }; };
    g.strokeStyle = 'rgb(166 220 232 / .5)'; g.lineWidth = 2.5;
    for (const k of [1, 0.66, 0.33]) { g.beginPath(); g.ellipse(cx, cy, rx * k, ry * k, 0, 0, 7); g.stroke(); g.lineWidth = 1.5; g.strokeStyle = 'rgb(166 220 232 / .26)'; }
    g.beginPath(); for (const a of [-0.61, 0.61]) { g.moveTo(cx, cy); g.lineTo(cx + Math.sin(a) * rx, cy - Math.cos(a) * ry); } g.stroke();
    // The front takes up the side it's on.
    const back = w.away(w.player.pos, new THREE.Vector3()).negate().applyQuaternion(inv), a = Math.atan2(back.z, back.x), flat = Math.hypot(back.x, back.z), half = 0.45 + 0.75 * w.heat;
    g.strokeStyle = CSS.take; g.lineWidth = 9 + 9 * w.heat; g.globalAlpha = 0.35 + 0.65 * flat;
    g.beginPath(); g.ellipse(cx, cy, rx + 9, ry + 9, 0, a - half, a + half); g.stroke(); g.globalAlpha = 1;
    for (const s of w.sites) {
      if (s.gone || s === w.place) continue;
      const o = place(v.copy(s.pos).sub(w.origin).sub(w.player.pos).clone());
      g.strokeStyle = 'rgb(232 226 212 / .5)'; g.lineWidth = 2; g.beginPath(); g.moveTo(o.x, o.y - 6); g.lineTo(o.x + 6, o.y); g.lineTo(o.x, o.y + 6); g.lineTo(o.x - 6, o.y); g.closePath(); g.stroke();
    }
    for (const b of w.bodies) if (b.weapon && !b.held) { const o = place(b.pos.clone().sub(w.player.pos)); g.fillStyle = CSS[b.weapon]; g.fillRect(o.x - 4, o.y - o.up - 4, 8, 8); }
    for (const x of w.enemies) {
      const o = place(x.pos.clone().sub(w.player.pos)), hot = x.state === 'approach' || x.state === 'windup' || x.state === 'ram' || x.railAim > 0, z = x.radius > 9 ? 11 : 7;
      g.strokeStyle = g.fillStyle = hot ? CSS.threat : CSS.bone; g.lineWidth = 2;
      g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(o.x, o.y - o.up); g.stroke();
      g.beginPath(); g.ellipse(o.x, o.y, 4, 2, 0, 0, 7); g.fill();
      g.beginPath(); g.moveTo(o.x, o.y - o.up - z); g.lineTo(o.x + z, o.y - o.up + z * 0.8); g.lineTo(o.x - z, o.y - o.up + z * 0.8); g.closePath(); g.fill();
    }
    g.fillStyle = CSS.ice; g.beginPath(); g.moveTo(cx, cy - 11); g.lineTo(cx + 8, cy + 8); g.lineTo(cx - 8, cy + 8); g.closePath(); g.fill();
    const m = w.gap * M_PER_U, n = w.enemies.length;
    this.text(m > 20000 ? `${Math.round(m / 1000)} km` : `${Math.max(0, Math.round(m / 10) * 10)} m`, 20, 380, 34, w.risk > 1 ? CSS.take : CSS.bone);
    this.text('Front', 20, 344, 22, CSS.bone2, 'left', 'B612', 400);
    this.text('Contacts', W - 20, 344, 22, CSS.bone2, 'right', 'B612', 400);
    this.text(String(n), W - 20, 380, 34, n ? CSS.threat : CSS.bone, 'right');
  }

  private ship(w: OpenWorld) {
    const { g } = this, p = w.player, k = Math.max(0, p.shield / T.player.shield), cx = 158, cy = 172, r = 128;
    g.lineWidth = 15; g.strokeStyle = 'rgb(166 220 232 / .16)'; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
    g.strokeStyle = k < 0.35 ? CSS.threat : CSS.ice; g.beginPath(); g.arc(cx, cy, r, Math.PI / 2 - Math.PI * k, Math.PI / 2 + Math.PI * k); g.stroke();
    // Hull, nose up: each section goes dark as it's lost.
    [[-70, 58, 34], [-6, 74, 44], [58, 52, 38]].forEach(([y, wide, tall], i) => {
      const alive = p.hull >= 3 - i;
      g.fillStyle = alive ? CSS.bone : 'rgb(255 90 60 / .16)'; g.strokeStyle = alive ? CSS.bone : CSS.threat; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(cx - wide / 2 + 6, cy + y - tall / 2); g.lineTo(cx + wide / 2 - 6, cy + y - tall / 2); g.lineTo(cx + wide / 2, cy + y + tall / 2); g.lineTo(cx - wide / 2, cy + y + tall / 2); g.closePath(); g.stroke(); if (alive) g.fill();
    });
    this.text('Shield', 20, 344, 22, CSS.bone2, 'left', 'B612', 400);
    this.text(String(Math.ceil(p.shield)), 20, 380, 34, k < 0.35 ? CSS.threat : CSS.bone);
    // Speed against the throttle, and the band where the ship turns best.
    const x = 372, top = 30, tall = 270, y = (f: number) => top + tall * (1 - Math.min(1.05, Math.max(0, f))), now = p.vel.dot(w.fwd) / HELM.speed.full, s = HELM.sweet, sweet = now >= s.from && now <= s.to;
    g.fillStyle = 'rgb(232 226 212 / .14)'; g.fillRect(x, top, 34, tall);
    g.fillStyle = CSS.bone; g.fillRect(x, y(now), 34, top + tall - y(now));
    g.strokeStyle = sweet ? CSS.ice : CSS.bone2; g.lineWidth = sweet ? 7 : 4; g.beginPath(); g.moveTo(x + 46, y(s.from)); g.lineTo(x + 46, y(s.to)); g.stroke();
    const t = y(w.helm.throttle); g.fillStyle = w.helm.throttle < 0 ? CSS.threat : CSS.bone; g.beginPath(); g.moveTo(x - 6, t); g.lineTo(x - 26, t - 11); g.lineTo(x - 26, t + 11); g.closePath(); g.fill();
    const v0 = p.vel.length() * M_PER_U;
    this.text(v0 > 2000 ? (v0 / 1000).toFixed(1) : String(Math.round(v0)), W - 20, 104, 66, CSS.bone, 'right', 'Saira Variable', 600);
    this.text(v0 > 2000 ? 'km/s' : 'm/s', W - 20, 138, 24, CSS.bone2, 'right', 'B612', 400);
    const ready = p.dashCd <= 0, state = w.travel === 'on' ? 'Burn' : w.travel === 'spool' ? 'Lighting' : p.drifting ? 'Slide' : 'Flight';
    this.text(state, W - 20, 232, 30, w.travel !== 'off' || p.drifting ? CSS.ice : CSS.bone, 'right');
    this.text(ready ? 'Dash ready' : 'Dash charging', W - 20, 300, 24, ready ? CSS.ice : CSS.bone2, 'right', 'B612', ready ? 700 : 400);
    this.text('Speed', x, 344, 22, CSS.bone2, 'left', 'B612', 400);
    this.text(w.helm.throttle < 0 ? 'Reverse' : `${Math.round(w.helm.throttle * 100)}% throttle`, x, 380, 28, CSS.bone);
  }
}
