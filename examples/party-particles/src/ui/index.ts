import type { World } from 'koota';
import Stats from 'three/addons/libs/stats.module.js';
import { particleActions } from '../particles/actions';
import { ParticleCycle } from '../particles/traits';
import './styles.css';

export function mountUI(world: World, parent: HTMLElement) {
  const panel = document.createElement('div');
  panel.className = 'particle-control';
  panel.innerHTML = `
    <label for="particle-limit">Particle limit</label>
    <input id="particle-limit" type="range" min="0" max="1000000" step="1000" />
    <output for="particle-limit" id="particle-limit-value"></output>
  `;

  const input = panel.querySelector('input')!;
  const output = panel.querySelector('output')!;
  input.valueAsNumber = world.get(ParticleCycle)!.limit;
  output.value = input.valueAsNumber.toLocaleString();

  const { setLimit } = particleActions(world);
  input.addEventListener('input', () => {
    setLimit(input.valueAsNumber);
    output.value = input.valueAsNumber.toLocaleString();
  });

  const fps = new Stats();
  fps.dom.style.pointerEvents = 'none';
  parent.append(panel, fps.dom);
  return fps;
}
