import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { T } from './tuning';

/** Live sliders for everything in tuning.ts. Changes last until reload; "Copy changes" gives you what to keep. */
export function makeTuner(): GUI {
  const base = structuredClone(T) as Record<string, Record<string, number>>;
  const gui = new GUI({ title: 'Tuning', width: 300 });
  const live = T as unknown as Record<string, Record<string, number>>;
  for (const [name, group] of Object.entries(live)) {
    const folder = gui.addFolder(name).close();
    for (const [key, value] of Object.entries(group)) folder.add(group, key, 0, value * 3 || 1);
  }
  const actions = {
    copy: () => {
      const diff: Record<string, Record<string, number>> = {};
      for (const [n, g] of Object.entries(live)) for (const [k, x] of Object.entries(g)) if (x !== base[n][k]) (diff[n] ??= {})[k] = Math.round(x * 1000) / 1000;
      void navigator.clipboard.writeText(JSON.stringify(diff, null, 2));
    },
    reset: () => gui.controllersRecursive().forEach((c) => c.reset()),
  };
  gui.add(actions, 'copy').name('Copy changes');
  gui.add(actions, 'reset').name('Reset all');
  gui.hide();
  return gui;
}
