import Stats from 'three/addons/libs/stats.module.js';

export function mountUI(parent: HTMLElement) {
  const fps = new Stats();
  fps.dom.style.pointerEvents = 'none';
  parent.append(fps.dom);
  return fps;
}
