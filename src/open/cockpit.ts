import * as THREE from 'three/webgpu';
import { Fn, abs, atan, cameraPosition, dot, float, length, max, normalize, positionWorld, smoothstep, texture, texture3D, time, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { Forge, vec, type Paint } from '../forge/kit';
import { CSS, M_PER_U } from '../render/palette';
import { keyName, settings } from '../settings';
import { weaponMaxAmmo } from '../sim/arsenal';
import { HELM } from '../sim/helm';
import type { OpenWorld } from '../sim/openWorld';
import { isHot, mountShots, planMount } from '../sim/weapons';
import { T } from '../tuning';
import { iconPath, PART_NAMES, SHIP_NAMES } from '../ui/icons';
import type { Assets } from './assets';
import { toGeometry } from './forged';
import { partMaterial } from './surface';

/**
 * Three low-profile floating holographic displays tucked just above the slim glare-shield cowling.
 * Gentle angles (yaw ±0.16, pitch -0.06) keep typography razor-sharp while leaving ~75% open space.
 * Format: [x right, z forward, y up, width, height, yawRad, pitchRad]
 */
const HOLOS = [
  [-0.405, 0.86, -0.334, 0.365, 0.188, 0.16, -0.06],
  [0, 0.90, -0.342, 0.375, 0.188, 0, -0.07],
  [0.405, 0.86, -0.334, 0.365, 0.188, -0.16, -0.06],
] as const;

const W = 768, H = 396;
const HW = 1024, HH = 680; // Canopy glass projected HUD canvas
const TAU = Math.PI * 2;
const v = new THREE.Vector3(), v2 = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
const SHORT: Record<string, string> = { Mouse0: 'LMB', Mouse2: 'RMB' };
const FIRE = ['fire1', 'fire2', 'fire3', 'fire4'] as const;

interface HitArc { ang: number; t: number; hull: boolean }

/**
 * Build a sleek, low-profile panoramic fighter cockpit chassis in code (in metres, pilot eye at origin, forward -Z).
 * Ultra-slim glare-shield tucked at the bottom edge + thin swept A-pillars pushed to the far periphery.
 */
function buildPanoramicChassis(): THREE.BufferGeometry {
  const f = new Forge(19);
  const dark: Paint = { c: [0.032, 0.035, 0.04], metal: 0.45, rough: 0.72, layer: 1 };
  const frame: Paint = { c: [0.09, 0.095, 0.105], metal: 0.8, rough: 0.46, layer: 1 };
  const trim: Paint = { c: [0.14, 0.145, 0.155], metal: 0.65, rough: 0.5, layer: 2 };
  const pad: Paint = { c: [0.025, 0.026, 0.03], metal: 0.1, rough: 0.9, layer: 0 };

  // Low sculpted glare-shield coaming (sits well below the sightline so space dominates the viewport).
  // Center bay drops slightly lower than the shoulders for an unobstructed center sightline.
  f.box(vec(0, -0.478, -0.90), vec(0.56, 0.048, 0.24), pad, 0.012);
  f.box(vec(0, -0.532, -0.98), vec(1.02, 0.11, 0.36), dark, 0.015);
  // Crisp chamfered metallic front lip & subtle recessed instrument emitters under each holo glass.
  f.box(vec(0, -0.452, -0.90), vec(0.36, 0.014, 0.045), frame, 0.004);
  f.both((s) => {
    // Angled side shoulders curving back along the cockpit sills.
    const a = vec(s * 0.27, -0.47, -0.90), b = vec(s * 0.68, -0.45, -0.78), c = vec(s * 0.92, -0.41, -0.50), d = vec(s * 0.98, -0.39, 0.15);
    f.tube(a, b, 0.032, 0.036, 8, pad);
    f.tube(b, c, 0.036, 0.04, 8, dark);
    f.tube(c, d, 0.04, 0.042, 8, dark);
    // Emitter bar beneath each side holo (aligned to gentler ±0.16 rad yaw).
    const p = vec(s * 0.405, -0.442, -0.855);
    f.at(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, s * -0.16, 0)), () => {
      f.box(vec(0, 0, 0), vec(0.34, 0.016, 0.045), frame, 0.004);
      f.box(vec(0, -0.022, -0.04), vec(0.39, 0.04, 0.14), pad, 0.008);
    });
    // Slim metallic grab-rail accents along the low rim.
    f.tube(vec(s * 0.21, -0.448, -0.88), vec(s * 0.60, -0.436, -0.78), 0.007, 0.007, 8, trim);
    // Ultra-thin panoramic A-pillars framing only the far outer corners (~82% unobstructed space).
    const p0 = vec(s * 0.78, -0.44, -0.64);
    const p1 = vec(s * 0.72, 0.14, -0.60);
    const p2 = vec(s * 0.52, 0.56, -0.52);
    const p3 = vec(s * 0.28, 0.70, -0.44);
    f.tube(p0, p1, 0.015, 0.014, 8, frame);
    f.tube(p1, p2, 0.014, 0.013, 8, frame);
    f.tube(p2, p3, 0.013, 0.014, 8, frame);
    // Subtle inner gasket & rear canopy rail.
    f.tube(vec(s * 0.79, -0.44, -0.64), vec(s * 0.92, -0.38, 0.25), 0.02, 0.022, 8, frame);
    f.tube(p3, vec(s * 0.34, 0.76, 0.35), 0.015, 0.016, 8, frame);
    // Low side consoles (tucked near periphery).
    f.box(vec(s * 0.76, -0.58, -0.32), vec(0.26, 0.10, 0.78), dark, 0.012);
    f.box(vec(s * 0.74, -0.525, -0.42), vec(0.20, 0.012, 0.24), trim, 0.004);
  });
  // Thin top canopy arch, sitting high above normal forward view.
  f.tube(vec(-0.28, 0.70, -0.44), vec(0.28, 0.70, -0.44), 0.014, 0.014, 8, frame);
  return toGeometry(f.done());
}

/**
 * Panoramic, low-profile reactive cockpit.
 * - Solid structure occupies only the lower ~16% rim + thin peripheral A-pillars (~78% open space).
 * - Three translucent floating holographic displays updated live at 60 Hz with radar sweeps, G-vector trail,
 *   weapon heat/charge/recoil, tether strain, and directional shield impacts.
 * - Diegetic projected canopy glass HUD (live pitch/roll horizon, G-load, front closing speed, threat banners).
 * - Physical reactive warning LEDs and dynamic cockpit interior lighting responding to combat and the supernova.
 */
export class Cockpit {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.02, 12);
  private readonly root = new THREE.Group();
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  private readonly fill = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  private readonly blast = new THREE.PointLight(0xffa060, 0, 8, 1.6);
  private readonly moodLight = new THREE.PointLight(0x88d4e8, 0.18, 2.6, 1.8);
  private readonly stick: THREE.Mesh;
  private readonly lever: THREE.Mesh;
  private readonly leds: { mesh: THREE.Mesh; mat: THREE.MeshBasicNodeMaterial; col: { value: THREE.Color } }[] = [];

  // Floating holographic MFD canvas (3 screens side-by-side)
  private readonly g: CanvasRenderingContext2D;
  private readonly face: THREE.CanvasTexture;
  // Diegetic projected canopy HUD canvas
  private readonly hg: CanvasRenderingContext2D;
  private readonly hudTex: THREE.CanvasTexture;

  private readonly power = uniform(1);
  private readonly glitch = uniform(0);
  private readonly sunAt = uniform(new THREE.Vector3(0, 0, 1));
  private readonly glare = uniform(new THREE.Vector3());
  private readonly broken = uniform(0);

  // Live reactive animation state
  calm = false;
  private readonly tilt = { x: 0, y: 0 };
  private readonly gTrail: { x: number; y: number }[] = [];
  private readonly firePulse = [0, 0, 0, 0];
  private readonly hitArcs: HitArc[] = [];
  private shieldLag = 1;
  private sweep = 0;
  private flicker = 0;
  private lastGap = 0;
  private closingRate = 0;
  private clock = 0;

  constructor(a: Assets, noise: THREE.Storage3DTexture, env: THREE.Texture) {
    const { scene, root, sun } = this, mat = partMaterial(noise, a.metal, 0.42, 1.8, 0.35, 0.45);
    mat.envMapIntensity = 0.65;
    const mesh = (g: THREE.BufferGeometry) => { const m = new THREE.Mesh(g, mat); m.userData = { heat: 0, flash: 0 }; m.castShadow = m.receiveShadow = true; m.frustumCulled = false; root.add(m); return m; };
    mesh(buildPanoramicChassis());
    this.stick = mesh(a.cabin.stick); this.stick.position.set(0.68, -0.56, -0.50);
    this.lever = mesh(a.cabin.lever); this.lever.position.set(-0.68, -0.58, -0.46);

    // 5 reactive physical LED annunciators embedded on the center glare-shield lip:
    // [0: SHIELD, 1: HEAT, 2: LOCK, 3: FRONT, 4: DRIVE]
    const ledGeo = new THREE.BoxGeometry(0.042, 0.006, 0.008);
    for (let i = 0; i < 5; i++) {
      const col = uniform(new THREE.Color(0x143040));
      const lm = new THREE.MeshBasicNodeMaterial();
      lm.colorNode = col;
      const m = new THREE.Mesh(ledGeo, lm);
      m.position.set((i - 2) * 0.064, -0.452, -0.88);
      m.frustumCulled = false;
      root.add(m);
      this.leds.push({ mesh: m, mat: lm, col });
    }

    // ---- Floating Translucent Holographic MFDs ----
    const canvas = document.createElement('canvas');
    canvas.width = W * 3; canvas.height = H;
    this.g = canvas.getContext('2d')!;
    this.face = new THREE.CanvasTexture(canvas);
    this.face.colorSpace = THREE.SRGBColorSpace; this.face.anisotropy = 16;
    this.face.generateMipmaps = true; this.face.minFilter = THREE.LinearMipmapLinearFilter;
    this.face.magFilter = THREE.LinearFilter;

    // Anti-glare smoked HUD glass: keeps high 12:1 text contrast even directly in front of the supernova.
    const holoMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.FrontSide });
    holoMat.fragmentNode = Fn(() => {
      const u = uv().toVar();
      // Live EMP/radiation horizontal scanline tear when damaged or exposed close to the supernova wall.
      const band = u.y.mul(42).add(time.mul(19)).sin().mul(u.y.mul(13).sub(time.mul(7.3)).sin());
      const jitter = band.mul(this.glitch).mul(0.012);
      u.x.addAssign(jitter);
      const sample = texture(this.face, u);
      const scan = u.y.mul(140).add(time.mul(4)).sin().mul(0.016).add(0.984);
      const rgb = sample.xyz.mul(1.16).mul(scan).mul(this.power);
      const alpha = sample.w.mul(this.power.mul(0.22).add(0.78));
      return vec4(rgb, alpha);
    })();

    HOLOS.forEach(([x, z, y, w, h, yaw, pitch], i) => {
      const g = new THREE.PlaneGeometry(w, h), t = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < t.count; k++) t.setX(k, (t.getX(k) + i) / 3);
      const m = new THREE.Mesh(g, holoMat);
      m.position.set(x, y, -z);
      m.quaternion.setFromEuler(e.set(pitch, yaw, 0, 'YXZ'));
      m.renderOrder = 4;
      m.frustumCulled = false;
      root.add(m);
    });

    // ---- Diegetic Canopy Glass Projected HUD (Artificial Horizon, Speed/Thermal Tapes, Live Alerts) ----
    // Uses NormalBlending with dark haloed strokes so readouts stay razor-sharp over BOTH dark space and the supernova!
    const hCanvas = document.createElement('canvas');
    hCanvas.width = HW; hCanvas.height = HH;
    this.hg = hCanvas.getContext('2d')!;
    this.hudTex = new THREE.CanvasTexture(hCanvas);
    this.hudTex.colorSpace = THREE.SRGBColorSpace; this.hudTex.anisotropy = 8;
    this.hudTex.generateMipmaps = true; this.hudTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.hudTex.magFilter = THREE.LinearFilter;
    const hudMat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.NormalBlending, depthWrite: false });
    hudMat.fragmentNode = Fn(() => {
      const u = uv().toVar();
      const tear = u.y.mul(55).sub(time.mul(23)).sin().mul(this.glitch).mul(0.0045);
      u.x.addAssign(tear);
      const s = texture(this.hudTex, u);
      return vec4(s.xyz.mul(this.power).mul(1.08), s.w.mul(this.power));
    })();
    const hudPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.62), hudMat);
    hudPlane.position.set(0, 0.02, -0.88);
    hudPlane.renderOrder = 6;
    hudPlane.frustumCulled = false;
    root.add(hudPlane);

    root.add(this.window(noise));

    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5, near: 0.2, far: 7 });
    sun.shadow.bias = -0.002; sun.shadow.normalBias = 0.008;

    this.moodLight.position.set(0, -0.26, -0.68);
    root.add(this.moodLight);
    scene.add(root, sun, sun.target, this.fill, this.blast);
    scene.environment = env;
  }

  /** The panoramic canopy glass: clean until starlight rakes across it, and cracked where hull impacts land. */
  private window(noise: THREE.Storage3DTexture) {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide });
    m.opacityNode = float(0);
    m.colorNode = Fn(() => {
      const d = normalize(positionWorld.sub(cameraPosition)).toVar(), at = uv().mul(vec2(9, 5)).toVar();
      const a = texture3D(noise, vec3(at.mul(0.9), 0.3), 0), b = texture3D(noise, vec3(at.x.mul(0.35).add(at.y.mul(0.2)), at.y.mul(3.1), 0.7), 0), c = texture3D(noise, vec3(at.mul(5.3), 0.1), 0);
      const scratch = b.z.pow(18).mul(0.08).add(c.z.pow(22).mul(0.05)), haze = a.x.mul(a.y).mul(0.035);
      const toward = max(0, dot(d, this.sunAt)), rake = toward.pow(5.5).mul(0.85).add(0.002);
      const light = this.glare.mul(scratch.add(haze)).mul(rake).toVar();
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

  /** Record a directional hit so the shield ring flashes on the exact side impacted. */
  hit(hull: boolean, localFrom?: THREE.Vector3) {
    this.flicker = hull ? 0.65 : 0.16;
    const ang = localFrom ? Math.atan2(localFrom.z, localFrom.x) : Math.random() * TAU;
    this.hitArcs.push({ ang, t: 0, hull });
    if (this.hitArcs.length > 6) this.hitArcs.shift();
  }

  /** Pulse a weapon mount card when that gun fires. */
  fired(slot: number) {
    if (slot >= 0 && slot < 4) this.firePulse[slot] = 1;
  }

  update(w: OpenWorld, main: THREE.PerspectiveCamera, ship: THREE.Quaternion, head: THREE.Vector3, sunDir: THREE.Vector3, sun: THREE.DirectionalLight, amb: THREE.HemisphereLight, envK: number, flash: number, dt: number) {
    const { camera: c, root } = this, h = w.helm;
    this.clock += dt;
    this.sweep = (this.sweep + dt * 2.1) % TAU;

    // Track real-time supernova closing speed (m/s), ignoring instant jumps/teleports.
    if (dt > 0.0001) {
      if (this.lastGap > 0) {
        const rate = ((this.lastGap - w.gap) * M_PER_U) / dt;
        if (Math.abs(rate) < 9500) this.closingRate += (rate - this.closingRate) * (1 - Math.exp(-4 * dt));
      }
      this.lastGap = w.gap;
    }

    // Keep the cockpit level with the ship (no upward tilt eating the sky!) so space fills the viewport.
    root.quaternion.copy(ship);
    c.position.copy(head).applyQuaternion(ship);
    c.quaternion.copy(main.quaternion);
    c.fov = main.fov; c.aspect = main.aspect; c.updateProjectionMatrix(); c.updateMatrixWorld();

    this.sunAt.value.copy(sunDir);
    this.sun.position.copy(sunDir).multiplyScalar(3.4);
    this.sun.color.copy(sun.color); this.sun.intensity = sun.intensity * 0.55;
    this.glare.value.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity * 0.14);
    this.fill.position.copy(amb.position); this.fill.color.copy(amb.color); this.fill.groundColor.copy(amb.groundColor); this.fill.intensity = amb.intensity * 1.15 + 0.1;
    this.scene.environmentIntensity = envK;
    this.blast.position.copy(v.set(0, 0.5, -1.4).applyQuaternion(ship));
    this.blast.intensity = flash;

    // Hands on controls react crisply to steering and throttle.
    const ease = 1 - Math.exp(-24 * dt);
    this.tilt.x += (h.stick.x - this.tilt.x) * ease; this.tilt.y += (h.stick.y - this.tilt.y) * ease;
    this.stick.rotation.set(this.tilt.y * 0.34, 0, -this.tilt.x * 0.36);
    this.lever.rotation.x = 0.42 - h.throttle * 0.85;

    // Decay reactive pulses & update G-force trail.
    for (let i = 0; i < 4; i++) this.firePulse[i] = Math.max(0, this.firePulse[i] - dt * 5.5);
    for (const a of this.hitArcs) a.t += dt;
    while (this.hitArcs.length && this.hitArcs[0].t > 1.0) this.hitArcs.shift();

    const shieldFrac = Math.max(0, w.player.shield / T.player.shield);
    this.shieldLag = Math.max(shieldFrac, this.shieldLag - dt * 0.45);
    if (dt > 0) {
      this.gTrail.push({ x: THREE.MathUtils.clamp(w.felt.x / 65, -1, 1), y: THREE.MathUtils.clamp(-w.felt.y / 65, -1, 1) });
      if (this.gTrail.length > 18) this.gTrail.shift();
    }

    // Reactive physical LED annunciators + dynamic cabin mood light!
    const locked = w.enemies.some((x) => !x.dead && x.railAim > 0);
    const hotGun = w.player.slots.some((s) => !!s && (isHot(s) || s.ammo <= 0));
    const frontDanger = w.gap < w.burnRange * 3 || w.heat > 0.65;
    const shieldWarn = shieldFrac < 0.3;
    const pulse = 0.5 + 0.5 * Math.sin(this.clock * 14);
    const slowPulse = 0.5 + 0.5 * Math.sin(this.clock * 5);

    this.leds[0].col.value.setRGB(shieldWarn ? 2.4 * pulse : 0.14, shieldWarn ? 0.25 : 0.65, shieldWarn ? 0.15 : 0.85);
    this.leds[1].col.value.setRGB(hotGun ? 2.2 * slowPulse : 0.12, hotGun ? 0.95 * slowPulse : 0.28, hotGun ? 0.18 : 0.34);
    this.leds[2].col.value.setRGB(locked ? 3.2 * pulse : 0.08, locked ? 0.18 : 0.14, locked ? 0.12 : 0.18);
    this.leds[3].col.value.setRGB(frontDanger ? 2.6 * pulse : 0.22 + w.heat * 1.4, frontDanger ? 0.72 * pulse : 0.25 + w.heat * 0.3, 0.10);
    this.leds[4].col.value.setRGB(w.travel !== 'off' ? 0.4 : 0.14, w.travel !== 'off' ? 1.8 : 0.52, w.travel !== 'off' ? 2.6 : 0.7);

    if (locked || shieldWarn) {
      this.moodLight.color.setRGB(1.0, 0.22, 0.16);
      this.moodLight.intensity = 0.22 + 0.38 * pulse;
    } else if (frontDanger) {
      this.moodLight.color.setRGB(1.0, 0.52, 0.18);
      this.moodLight.intensity = 0.22 + 0.3 * w.heat;
    } else if (w.travel === 'on' || w.player.dashTime > 0) {
      this.moodLight.color.setRGB(0.45, 0.88, 1.0);
      this.moodLight.intensity = 0.36;
    } else {
      this.moodLight.color.setRGB(0.55, 0.80, 0.92);
      this.moodLight.intensity = 0.16;
    }

    const hull = w.player.hull;
    this.broken.value = Math.max(0, T.player.hull - hull);
    this.flicker = Math.max(0, this.flicker - dt);
    const cmeExposed = w.cme.state === 'active' && !w.cmeCovered ? 0.65 : 0;
    const radEmp = !this.calm ? Math.max(!w.sheltered ? Math.max(0, w.heat - 0.52) * 2.1 : 0, cmeExposed, w.pulsarHit * 0.95) : 0;
    const radBurst = radEmp > 0.15 && Math.sin(this.clock * 19.7) * Math.sin(this.clock * 7.3) > 0.62 ? radEmp : 0;
    this.glitch.value = this.calm ? 0 : Math.min(1.3, Math.max(this.flicker > 0 ? 1 : 0, radEmp * 0.45 + radBurst * 0.85));
    const hitDip = this.flicker > 0 ? 0.38 + 0.62 * Number(Math.sin(this.flicker * 88) > 0) : 1;
    const empDip = radBurst > 0.35 ? 0.78 + 0.22 * Math.sin(this.clock * 74) : 1;
    this.power.value = this.calm ? 1 : hitDip * empDip;

    // Live 60 Hz canvas redraw — crisp, butter-smooth real-time instruments!
    this.draw(w);
    this.face.needsUpdate = true;
    this.drawCanopyHud(w);
    this.hudTex.needsUpdate = true;
  }

  // ---- Floating Holographic MFDs ----

  private text(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, size: number, col = '#f2eee6', align: CanvasTextAlign = 'left', face = 'B612', weight = 700) {
    ctx.font = `${weight} ${size}px '${face}', sans-serif`;
    ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(2, 5, 10, 0.94)';
    ctx.lineWidth = Math.max(3.5, size * 0.16);
    ctx.strokeText(t, x, y);
    ctx.fillStyle = col;
    ctx.fillText(t, x, y);
  }

  private pill(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, size: number, fg: string, bg: string, border: string, align: 'left' | 'right' | 'center' = 'left') {
    ctx.font = `700 ${size}px 'B612', sans-serif`;
    const tw = ctx.measureText(label).width;
    const px = 12, h = size + 12, w = tw + px * 2;
    const bx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    const by = y - size - 4;
    ctx.fillStyle = bg; ctx.fillRect(bx, by, w, h);
    ctx.strokeStyle = border; ctx.lineWidth = 2; ctx.strokeRect(bx, by, w, h);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = fg;
    ctx.fillText(label, bx + px, y);
  }

  private draw(w: OpenWorld) {
    const { g } = this;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W * 3, H);

    // High-contrast smoked polarized HUD glass with crisp corner brackets (anti-glare even over HDR supernova core).
    for (let i = 0; i < 3; i++) {
      const ox = i * W;
      const bg = g.createLinearGradient(ox, 0, ox, H);
      bg.addColorStop(0, 'rgba(5, 11, 18, 0.95)');
      bg.addColorStop(1, 'rgba(3, 7, 13, 0.98)');
      g.fillStyle = bg;
      g.fillRect(ox + 5, 5, W - 10, H - 10);
      // Subtle full glass rim + bright corner brackets.
      g.strokeStyle = 'rgba(155, 215, 232, 0.24)'; g.lineWidth = 1.5;
      g.strokeRect(ox + 5, 5, W - 10, H - 10);
      g.strokeStyle = 'rgba(175, 230, 245, 0.78)'; g.lineWidth = 3;
      const L = 24;
      for (const [cx, cy, dx, dy] of [[ox + 6, 6, 1, 1], [ox + W - 6, 6, -1, 1], [ox + 6, H - 6, 1, -1], [ox + W - 6, H - 6, -1, -1]]) {
        g.beginPath(); g.moveTo(cx + dx * L, cy); g.lineTo(cx, cy); g.lineTo(cx, cy + dy * L); g.stroke();
      }
      g.strokeStyle = 'rgba(166, 220, 232, 0.22)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(ox + 26, 52); g.lineTo(ox + W - 26, 52); g.stroke();
    }

    g.lineJoin = 'round'; g.lineCap = 'butt';
    this.guns(w);
    g.setTransform(1, 0, 0, 1, W, 0); this.scanner(w);
    g.setTransform(1, 0, 0, 1, W * 2, 0); this.ship(w);
  }

  /** Left Holo: High-contrast weapon cards, bold ammo blocks, keycap badges, thermal bars, and live tether gauge. */
  private guns(w: OpenWorld) {
    const { g } = this;
    this.text(g, 'WEAPONS', 26, 39, 24, CSS.ice, 'left');
    const t = w.tether;
    const tLabel = t.mode === 'rip' ? 'RIPPING' : t.mode === 'hold' ? 'TOWING' : t.mode === 'swing' ? 'ANCHORED' : t.mode === 'reel' ? 'REELING' : 'TETHER READY';
    const tCol = t.mode === 'rip' ? CSS.take : t.mode === 'idle' ? '#c8d6de' : CSS.ice;
    this.pill(g, tLabel, W - 26, 38, 19, tCol, t.mode === 'rip' ? 'rgba(255,138,61,0.22)' : 'rgba(166,220,232,0.10)', t.mode === 'rip' ? CSS.take : 'rgba(166,220,232,0.38)', 'right');

    const towed = t.body?.weapon ? { kind: t.body.weapon, shots: mountShots(t.body.weapon, t.body.charge, t.body.spec), spec: t.body.spec }
      : t.module && t.module.kind !== 'plate' && t.module.kind !== 'core' && t.module.kind !== 'emitter' ? { kind: t.module.kind, shots: weaponMaxAmmo(t.module.kind, t.module.spec), spec: t.module.spec } : null;
    const plan = towed && planMount(w.player.slots, towed.kind);

    const bw = 348, bh = 128;
    w.player.slots.forEach((s, i) => {
      const x = 26 + (i % 2) * (bw + 20), y = 66 + (i >> 1) * (bh + 14);
      const key = settings.keys[FIRE[i]], out = !!s && s.ammo <= 0, hot = !!s && !out && isHot(s);
      const incoming = plan?.slot === i ? towed : null;
      const col = incoming ? CSS.take : !s ? '#7a8a96' : out ? CSS.take : CSS[s.kind];
      const kick = this.firePulse[i];

      // Solid dark inner card with reactive recoil flash.
      g.fillStyle = incoming ? 'rgba(255, 138, 61, 0.18)' : kick > 0.02 ? `rgba(255, 224, 175, ${(0.14 + kick * 0.28).toFixed(2)})` : s ? 'rgba(14, 24, 34, 0.78)' : 'rgba(8, 14, 22, 0.55)';
      g.fillRect(x, y, bw, bh);
      g.strokeStyle = s || incoming ? col : 'rgba(155, 200, 218, 0.25)';
      g.lineWidth = kick > 0.2 ? 4 : s || incoming ? 2.8 : 1.5;
      g.strokeRect(x, y, bw, bh);

      // High-contrast keycap pill in top-right corner.
      const kText = SHORT[key] ?? keyName(key);
      this.pill(g, kText, x + bw - 10, y + 32, 19, s ? '#f4f1ea' : '#96a6b2', 'rgba(4, 10, 16, 0.9)', s ? 'rgba(220, 232, 240, 0.5)' : 'rgba(140, 170, 188, 0.28)', 'right');

      const shown = s?.kind ?? incoming?.kind ?? null;
      if (!shown) {
        this.text(g, 'OPEN', x + 20, y + 76, 24, 'rgba(175, 195, 208, 0.48)', 'left', 'B612', 700);
        return;
      }
      g.save(); g.translate(x + 14, y + 12); g.scale(1.85, 1.85); g.strokeStyle = col; g.lineWidth = 1.9; g.stroke(iconPath(shown)); g.restore();
      const shortName = PART_NAMES[shown].toUpperCase().replace(' CANNON', '').replace(' DISCHARGER', '');
      this.text(g, shortName, x + 68, y + 36, 23, '#f6f3ec');
      const specTag = s?.spec?.tag ?? incoming?.spec?.tag;
      if (specTag) this.text(g, specTag, x + 68, y + 57, 15, col, 'left', 'B612', 700);

      if (out) {
        const flash = Math.sin(this.clock * 14) > 0;
        this.text(g, 'EMPTY — THROW', x + 16, y + 88, 22, flash ? CSS.take : '#ffaa66');
      } else {
        const max = s?.max ?? weaponMaxAmmo(shown, incoming?.spec), have = s ? s.ammo : 0, gain = incoming ? Math.min(max, have + incoming.shots) : have;
        const barW = bw - 102;
        const cells = Math.min(10, max);
        const pw = Math.min(28, barW / cells - 5);
        const fillHave = max > 10 ? Math.ceil((have / max) * cells) : have;
        const fillGain = max > 10 ? Math.ceil((gain / max) * cells) : gain;
        for (let k = 0; k < cells; k++) {
          g.fillStyle = k < fillHave ? col : k < fillGain ? 'rgba(255, 138, 61, 0.65)' : 'rgba(220, 230, 238, 0.16)';
          g.fillRect(x + 16 + k * (pw + 5), y + 66, pw, 20);
        }
        this.text(g, `${have}/${max}`, x + bw - 14, y + 84, 23, '#f2eee6', 'right');
        // Live railgun charge progress bar!
        if (s && s.charge > 0) {
          g.fillStyle = '#ffffff';
          g.fillRect(x + 16, y + 92, (bw - 32) * s.charge, 8);
        }
      }
      // Crisp thermal bar along bottom of mount card.
      const heat = s ? Math.min(1, s.heat) : 0;
      g.fillStyle = 'rgba(220, 232, 240, 0.16)'; g.fillRect(x + 16, y + bh - 18, bw - 32, 9);
      g.fillStyle = hot ? CSS.threat : heat > 0.35 ? '#ffb547' : CSS.ice;
      g.fillRect(x + 16, y + bh - 18, (bw - 32) * heat, 9);
    });

    // Bottom live tether strain / primary status strip.
    const ty = H - 20;
    if (t.mode === 'rip') {
      const vib = Math.sin(this.clock * 90) * t.strain * 3;
      this.text(g, `RIPPING ${Math.round(t.strain * 100)}%`, 26, ty, 22, CSS.take);
      g.fillStyle = 'rgba(255, 138, 61, 0.22)'; g.fillRect(245, ty - 19, W - 271, 20);
      g.fillStyle = CSS.take; g.fillRect(245, ty - 19 + vib * 0.35, (W - 271) * Math.min(1, t.strain), 20);
    } else {
      const active = w.assist ? `LOCK: ${SHIP_NAMES[w.assist.enemy.type][0].toUpperCase()} · ${PART_NAMES[w.assist.module.kind].toUpperCase()}` : 'AUTOCANNONS ONLINE';
      this.text(g, active, 26, ty, 22, w.assist ? CSS.ice : '#c5d2da');
    }
  }

  /** Center Holo: High-contrast 3D rotating tactical radar, shockwaves, contacts, and BIG front distance/rate readout. */
  private scanner(w: OpenWorld) {
    const { g } = this;
    this.text(g, `Z${w.zone} · ${Math.round(w.escapeProgress * 100)}% RIM`, 26, 39, 22, CSS.ice, 'left');
    const n = w.enemies.length;
    this.pill(g, n ? `${n} HOSTILE${n === 1 ? '' : 'S'}` : 'CLEAR', W - 26, 38, 19, n ? '#ff6a5c' : '#9fb2be', n ? 'rgba(255, 69, 52, 0.18)' : 'rgba(166, 220, 232, 0.08)', n ? 'rgba(255, 85, 68, 0.7)' : 'rgba(166, 220, 232, 0.28)', 'right');

    const cx = W / 2, cy = 198, rx = 304, ry = 118, inv = q.copy(w.helm.quat).invert(), far = 1500;
    const place = (p: THREE.Vector3) => {
      v.copy(p).applyQuaternion(inv);
      const d = v.length(), k = Math.min(1, Math.log1p(d / 60) / Math.log1p(far / 60)) / (d || 1);
      return { x: cx + v.x * k * rx, y: cy + v.z * k * ry, up: v.y * k * ry * 0.9, d };
    };

    // Animated rotating radar sweep wedge!
    g.save();
    g.translate(cx, cy); g.scale(1, ry / rx);
    const sw = this.sweep;
    const grad = g.createRadialGradient(0, 0, 10, 0, 0, rx);
    grad.addColorStop(0, 'rgba(166, 220, 232, 0.03)');
    grad.addColorStop(1, 'rgba(166, 220, 232, 0.26)');
    g.fillStyle = grad;
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, rx, sw - 0.55, sw); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(180, 235, 248, 0.72)'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(sw) * rx, Math.sin(sw) * rx); g.stroke();
    g.restore();

    // Crisp range rings & forward firing cone.
    for (const [k, a] of [[1, 0.62], [0.66, 0.32], [0.33, 0.24]] as const) {
      g.strokeStyle = `rgba(170, 226, 240, ${a})`; g.lineWidth = k === 1 ? 2.6 : 1.6;
      g.beginPath(); g.ellipse(cx, cy, rx * k, ry * k, 0, 0, TAU); g.stroke();
    }
    g.strokeStyle = 'rgba(170, 226, 240, 0.30)'; g.lineWidth = 1.6;
    g.beginPath(); for (const a of [-0.55, 0.55]) { g.moveTo(cx, cy); g.lineTo(cx + Math.sin(a) * rx, cy - Math.cos(a) * ry); } g.stroke();

    // Live expanding supernova pressure-wave pulses on the radar!
    for (const r of w.waves) {
      const distToWave = Math.abs(r - (w.radius + w.gap));
      if (distToWave > 16000) continue;
      const frac = 1 - distToWave / 16000;
      g.strokeStyle = `rgba(255, 175, 95, ${(0.72 * (1 - frac * 0.55)).toFixed(2)})`;
      g.lineWidth = 3.5;
      g.beginPath(); g.ellipse(cx, cy, rx * (1 - frac * 0.85), ry * (1 - frac * 0.85), 0, 0, TAU); g.stroke();
    }

    // Supernova bearing arc — bold, unmistakable glow along the rim.
    const back = w.away(w.player.pos, v2).negate().applyQuaternion(inv);
    const a = Math.atan2(back.z, back.x), flat = Math.hypot(back.x, back.z), half = 0.42 + 0.72 * w.heat;
    g.strokeStyle = w.gap < w.burnRange * 2 ? '#ff5040' : '#ff9848';
    g.lineWidth = 10 + 8 * w.heat; g.globalAlpha = (0.55 + 0.45 * flat) * (0.85 + 0.15 * Math.sin(this.clock * (4 + w.heat * 12)));
    g.beginPath(); g.ellipse(cx, cy, rx + 8, ry + 8, 0, a - half, a + half); g.stroke(); g.globalAlpha = 1;

    // Sites (critical countdown sites pulse molten amber!), loose weapons, and large high-contrast 3D enemy blips!
    for (const s of w.sites) {
      if (s.gone || s === w.place) continue;
      const o = place(v.copy(s.pos).sub(w.origin).sub(w.player.pos).clone());
      const crit = w.isCritical(s);
      g.strokeStyle = crit ? CSS.take : 'rgba(232, 226, 212, 0.56)'; g.lineWidth = crit ? 2.8 : 2;
      g.beginPath(); g.moveTo(o.x, o.y - 6); g.lineTo(o.x + 6, o.y); g.lineTo(o.x, o.y + 6); g.lineTo(o.x - 6, o.y); g.closePath(); g.stroke();
    }
    for (const b of w.bodies) if (b.weapon && !b.held) { const o = place(b.pos.clone().sub(w.player.pos)); g.fillStyle = CSS[b.weapon]; g.fillRect(o.x - 5, o.y - o.up - 5, 10, 10); }
    for (const x of w.enemies) {
      const o = place(x.pos.clone().sub(w.player.pos)), hot = x.state === 'approach' || x.state === 'windup' || x.state === 'ram' || x.railAim > 0;
      const targeted = w.assist?.enemy === x, z = x.capital ? 15 : x.radius > 9 ? 12 : 9.5;
      g.strokeStyle = g.fillStyle = hot ? '#ff5544' : targeted ? '#7be6ff' : '#f4f0e6'; g.lineWidth = 2.6;
      g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(o.x, o.y - o.up); g.stroke();
      g.beginPath(); g.ellipse(o.x, o.y, 4.5, 2.2, 0, 0, TAU); g.fill();
      g.beginPath(); g.moveTo(o.x, o.y - o.up - z); g.lineTo(o.x + z, o.y - o.up + z * 0.85); g.lineTo(o.x - z, o.y - o.up + z * 0.85); g.closePath(); g.fill();
      if (x.railAim > 0 || targeted) {
        const rr = z + 6 + Math.sin(this.clock * 16) * 2.5;
        g.strokeStyle = x.railAim > 0 ? '#ff5544' : '#7be6ff'; g.lineWidth = 2.4;
        g.beginPath(); g.arc(o.x, o.y - o.up, rr, 0, TAU); g.stroke();
      }
    }
    // Player ship chevron dead center.
    g.fillStyle = '#e8f9ff'; g.beginPath(); g.moveTo(cx, cy - 13); g.lineTo(cx + 9, cy + 9); g.lineTo(cx - 9, cy + 9); g.closePath(); g.fill();

    // Bottom BIG Front Distance + Closing Rate / Umbra Shelter pill!
    const m = w.gap * M_PER_U;
    const distStr = m > 20000 ? `${Math.round(m / 1000)} km` : `${Math.max(0, Math.round(m / 10) * 10)} m`;
    const absRate = Math.abs(this.closingRate), sign = this.closingRate >= 0 ? '+' : '-';
    const closeStr = absRate >= 1000 ? `${sign}${(absRate / 1000).toFixed(1)} km/s` : `${sign}${Math.round(absRate)} m/s`;
    this.text(g, `FRONT  ${distStr}`, 26, H - 20, 28, w.risk > 1 ? '#ff9644' : '#f4f1ea');
    if (w.sheltered) {
      this.pill(g, 'UMBRA SAFE', W - 26, H - 20, 21, CSS.ice, 'rgba(130, 215, 235, 0.22)', CSS.ice, 'right');
    } else {
      this.text(g, closeStr, W - 26, H - 20, 26, this.closingRate > 120 ? '#ff9848' : '#d2dce2', 'right');
    }
  }

  /** Right Holo: Clean, spacious Shield/Hull ring + Speed/Throttle/Boost/G-Load telemetry. */
  private ship(w: OpenWorld) {
    const { g } = this, p = w.player, k = Math.max(0, p.shield / T.player.shield);
    this.text(g, 'SYSTEMS', 26, 39, 24, CSS.ice, 'left');
    const state = w.travel === 'on' ? 'TRAVEL BURN' : w.travel === 'spool' ? (w.jammed ? 'JAMMED' : 'SPOOLING') : p.drifting ? 'FA-OFF' : 'CRUISE';
    const stCol = w.jammed ? '#ff6456' : w.travel !== 'off' || p.drifting ? CSS.ice : '#c8d6de';
    this.pill(g, state, W - 26, 38, 19, stCol, w.jammed ? 'rgba(255,69,52,0.22)' : 'rgba(166,220,232,0.10)', w.jammed ? '#ff6456' : 'rgba(166,220,232,0.36)', 'right');

    // Left Half: Bold Shield Ring + Drain Lag + Directional Hit Arcs + 3 Hull Sections.
    const cx = 148, cy = 192, r = 104;
    g.lineWidth = 14; g.strokeStyle = 'rgba(166, 220, 232, 0.16)'; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke();
    g.strokeStyle = 'rgba(255, 138, 61, 0.52)'; g.beginPath(); g.arc(cx, cy, r, Math.PI / 2 - Math.PI * this.shieldLag, Math.PI / 2 + Math.PI * this.shieldLag); g.stroke();
    g.strokeStyle = k < 0.3 ? '#ff5544' : '#7ae2f5'; g.beginPath(); g.arc(cx, cy, r, Math.PI / 2 - Math.PI * k, Math.PI / 2 + Math.PI * k); g.stroke();
    for (const h of this.hitArcs) {
      const f = Math.max(0, 1 - h.t);
      g.strokeStyle = h.hull ? `rgba(255, 78, 60, ${f.toFixed(2)})` : `rgba(195, 242, 255, ${f.toFixed(2)})`;
      g.lineWidth = h.hull ? 14 : 10;
      g.beginPath(); g.arc(cx, cy, r + 11 + (1 - f) * 6, h.ang - 0.55, h.ang + 0.55); g.stroke();
    }
    [[-54, 48, 26], [-4, 62, 34], [48, 44, 28]].forEach(([y, wide, tall], i) => {
      const alive = p.hull >= 3 - i;
      g.fillStyle = alive ? '#f2eee6' : 'rgba(255, 69, 52, 0.22)';
      g.strokeStyle = alive ? '#f2eee6' : '#ff5544'; g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(cx - wide / 2 + 5, cy + y - tall / 2); g.lineTo(cx + wide / 2 - 5, cy + y - tall / 2);
      g.lineTo(cx + wide / 2, cy + y + tall / 2); g.lineTo(cx - wide / 2, cy + y + tall / 2);
      g.closePath(); g.stroke(); if (alive) g.fill();
    });
    this.text(g, `SHIELD  ${Math.ceil(p.shield)}%`, 26, H - 20, 27, k < 0.3 ? '#ff6456' : '#f4f1ea');

    // Center Divider: Vertical Velocity + Throttle + Agility Sweet-Spot Bar.
    const sx = 326, top = 74, tall = 236, y = (f: number) => top + tall * (1 - Math.min(1.08, Math.max(0, f)));
    const now = p.vel.dot(w.fwd) / HELM.speed.full, s = HELM.sweet, sweet = now >= s.from && now <= s.to;
    g.fillStyle = 'rgba(220, 232, 240, 0.16)'; g.fillRect(sx, top, 32, tall);
    g.fillStyle = sweet ? '#7ae2f5' : '#f0ece4'; g.fillRect(sx, y(now), 32, top + tall - y(now));
    g.strokeStyle = sweet ? '#7ae2f5' : '#9fb2be'; g.lineWidth = sweet ? 8 : 4;
    g.beginPath(); g.moveTo(sx + 42, y(s.from)); g.lineTo(sx + 42, y(s.to)); g.stroke();
    const ty = y(w.helm.throttle);
    g.fillStyle = w.helm.throttle < 0 ? '#ff5544' : '#f4f1ea';
    g.beginPath(); g.moveTo(sx - 5, ty); g.lineTo(sx - 23, ty - 10); g.lineTo(sx - 23, ty + 10); g.closePath(); g.fill();

    // Right Column: HUGE Crisp Speed Readout, Boost Bar, and Live G-Load Vector!
    const v0 = p.vel.length() * M_PER_U;
    const speedStr = v0 > 2000 ? (v0 / 1000).toFixed(1) : String(Math.round(v0));
    this.text(g, speedStr, W - 92, 152, 80, '#f8f6f0', 'right', 'Saira Variable', 600);
    this.text(g, v0 > 2000 ? 'km/s' : 'm/s', W - 26, 152, 24, '#b8c8d2', 'right', 'B612', 700);

    // Boost Capacitor Bar (thick & unmistakable).
    const dashFill = Math.min(1, 1 - p.dashCd / HELM.boost.cooldown);
    this.text(g, dashFill >= 1 ? 'BOOST READY' : 'BOOST CHARGING', W - 26, 206, 21, dashFill >= 1 ? CSS.ice : '#a8bac6', 'right');
    g.fillStyle = 'rgba(166, 220, 232, 0.18)'; g.fillRect(422, 218, W - 448, 16);
    g.fillStyle = dashFill >= 1 ? '#7ae2f5' : '#b8c8d2'; g.fillRect(422, 218, (W - 448) * dashFill, 16);

    // Compact Live G-Force Vector Scope + Bold G-Load Readout.
    const gx = 468, gy = 294, gr = 42;
    g.fillStyle = 'rgba(8, 16, 26, 0.85)'; g.beginPath(); g.arc(gx, gy, gr, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(166, 220, 232, 0.42)'; g.lineWidth = 2;
    g.beginPath(); g.arc(gx, gy, gr, 0, TAU); g.stroke();
    g.beginPath(); g.moveTo(gx - gr, gy); g.lineTo(gx + gr, gy); g.moveTo(gx, gy - gr); g.lineTo(gx, gy + gr); g.stroke();
    for (let i = 1; i < this.gTrail.length; i++) {
      const f = i / this.gTrail.length;
      const a0 = this.gTrail[i - 1], a1 = this.gTrail[i];
      g.strokeStyle = `rgba(122, 226, 245, ${(f * 0.88).toFixed(2)})`; g.lineWidth = 1.5 + f * 3;
      g.beginPath(); g.moveTo(gx + a0.x * gr, gy + a0.y * gr); g.lineTo(gx + a1.x * gr, gy + a1.y * gr); g.stroke();
    }
    const lastG = this.gTrail.at(-1) ?? { x: 0, y: 0 };
    const gs = (w.felt.length() * M_PER_U) / 9.81;
    g.fillStyle = gs > 8 ? '#ff9848' : '#7ae2f5';
    g.beginPath(); g.arc(gx + lastG.x * gr, gy + lastG.y * gr, 6, 0, TAU); g.fill();
    this.text(g, `${gs.toFixed(1)} G`, W - 26, 304, 27, gs > 8 ? '#ff9848' : '#f2eee6', 'right');
    this.text(g, w.helm.throttle < 0 ? 'REVERSE' : `THR  ${Math.round(w.helm.throttle * 100)}%`, W - 26, H - 20, 25, '#f2eee6', 'right');
  }

  /** Helper: draw a crisp dual-pass path (dark contrast halo first, then bright foreground stroke) for canopy glass. */
  private glassStroke(fg: string, width: number, drawPath: () => void) {
    const { hg } = this;
    hg.strokeStyle = 'rgba(3, 7, 13, 0.92)';
    hg.lineWidth = width + 4.0;
    hg.beginPath(); drawPath(); hg.stroke();
    hg.strokeStyle = fg;
    hg.lineWidth = width;
    hg.beginPath(); drawPath(); hg.stroke();
  }

  /** Diegetic Canopy Glass Projection: crisp dark-haloed roll horizon, readable speed/heat tapes, and threat banners. */
  private drawCanopyHud(w: OpenWorld) {
    const { hg } = this, cx = HW / 2, cy = HH / 2;
    hg.setTransform(1, 0, 0, 1, 0, 0);
    hg.clearRect(0, 0, HW, HH);
    hg.lineCap = 'round'; hg.lineJoin = 'round';

    // Subtle live roll-bank horizon ticks around center (moves cleanly with ship roll!).
    const roll = Math.atan2(w.right.y, w.up.y);
    const pitch = Math.asin(THREE.MathUtils.clamp(w.fwd.y, -1, 1));
    const py = THREE.MathUtils.clamp(pitch * 185, -115, 115);
    hg.save();
    hg.translate(cx, cy);
    hg.rotate(-roll);
    this.glassStroke('rgba(195, 238, 250, 0.56)', 2.0, () => {
      for (const side of [-1, 1]) {
        hg.moveTo(side * 134, py); hg.lineTo(side * 182, py); hg.lineTo(side * 182, py + 10);
      }
    });
    this.glassStroke('rgba(195, 238, 250, 0.34)', 1.5, () => {
      for (const side of [-1, 1]) {
        for (const off of [-56, 56]) {
          hg.moveTo(side * 146, py + off); hg.lineTo(side * 172, py + off);
        }
      }
    });
    hg.restore();

    // Outer vertical telemetry brackets: Left = Speed, Right = Supernova Thermal Load.
    // Dark-haloed strokes guarantee 100% readability even directly in front of the blinding supernova!
    const speedFrac = Math.min(1, w.player.vel.length() / HELM.speed.full);
    this.glassStroke('rgba(190, 235, 248, 0.45)', 2.0, () => {
      hg.moveTo(168, cy - 96); hg.lineTo(158, cy - 96); hg.lineTo(158, cy + 96); hg.lineTo(168, cy + 96);
    });
    const sy = cy + 96 - speedFrac * 192;
    this.glassStroke('rgba(175, 238, 255, 0.96)', 4.2, () => {
      hg.moveTo(158, cy + 96); hg.lineTo(158, sy);
    });
    this.pill(hg, `${Math.round(w.player.vel.length() * M_PER_U)}`, 146, sy + 8, 22, '#f6f9fb', 'rgba(4, 9, 15, 0.88)', 'rgba(175, 230, 245, 0.55)', 'right');

    const heat = w.heat;
    this.glassStroke(heat > 0.6 ? 'rgba(255, 148, 72, 0.82)' : 'rgba(190, 235, 248, 0.52)', 2.2, () => {
      hg.moveTo(HW - 168, cy - 96); hg.lineTo(HW - 158, cy - 96); hg.lineTo(HW - 158, cy + 96); hg.lineTo(HW - 168, cy + 96);
    });
    const hy = cy + 96 - heat * 192;
    this.glassStroke(heat > 0.6 ? '#ff8e3c' : 'rgba(255, 195, 128, 0.92)', 4.2, () => {
      hg.moveTo(HW - 158, cy + 96); hg.lineTo(HW - 158, hy);
    });
    if (heat > 0.08) this.pill(hg, `${Math.round(heat * 100)}%`, HW - 146, hy + 8, 22, heat > 0.6 ? '#ff9848' : '#f4ece0', 'rgba(4, 9, 15, 0.88)', heat > 0.6 ? 'rgba(255, 148, 72, 0.7)' : 'rgba(255, 195, 128, 0.48)', 'left');

    // Reactive alert strip projected high on the glass — ONLY shows when a real threat/event is active!
    const locked = w.enemies.find((x) => !x.dead && x.railAim > 0);
    let alert = '', alertCol = CSS.take;
    if (locked) { alert = locked.railAim > locked.aimTime - locked.lockTime ? 'RAIL LOCK — EVADE' : 'RAILGUN TRACKING'; alertCol = '#ff5848'; }
    else if (w.gap < w.burnRange) { alert = 'THERMAL CRITICAL — OUTRUN FRONT'; alertCol = '#ff5848'; }
    else if (w.pulsarHit > 0.15) { alert = 'PULSAR BEAM — EMP INTERFERENCE'; alertCol = '#7ae2f5'; }
    else if (w.cme.state === 'active') { alert = w.cmeCovered ? 'CME SQUALL — COVERED' : 'CME RADIATION SQUALL — SEEK COVER'; alertCol = w.cmeCovered ? CSS.ice : '#ff9848'; }
    else if (w.cme.state === 'warn') { alert = `CME INBOUND (${Math.ceil(w.cme.timer)}s) — SEEK COVER`; alertCol = '#ff9848'; }
    else if (w.slingshot > 0.15) { alert = `GRAVITY ASSIST +${Math.round(w.slingshot * 35)}%`; alertCol = CSS.ice; }
    else if (w.sheltered && w.gap < 15000) { alert = 'UMBRA SHADOW — RADIATION SHIELDED'; alertCol = CSS.ice; }
    else if (w.heat > 0.68 && !w.sheltered) { alert = 'RADIATION / EMP INTERFERENCE'; alertCol = '#ff9848'; }
    else if (w.player.shield <= 0) { alert = 'SHIELD OFFLINE'; alertCol = '#ff5848'; }
    else if (w.regions[0]?.genome.tag) { alert = `${w.regions[0].name.toUpperCase()} — ${w.regions[0].genome.tag}`; alertCol = CSS.ice; }
    if (alert) {
      this.pill(hg, alert, cx, 118, 23, alertCol, 'rgba(6, 12, 18, 0.86)', alertCol, 'center');
    }
  }
}
