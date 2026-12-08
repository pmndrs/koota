import type { World } from 'koota';
import Stats from 'three/addons/libs/stats.module.js';
import { boidActions } from '../boids/actions';
import { Position, Velocity } from '../boids/traits';
import './styles.css';

export function mountUI(world: World, parent: HTMLElement) {
  const panel = document.createElement('div');
  panel.className = 'boid-control';
  panel.innerHTML = `
    <label for="boid-count">Boids</label>
    <input id="boid-count" type="range" min="0" max="5000" step="100" />
    <output for="boid-count"></output>
  `;

  const input = panel.querySelector('input')!;
  const output = panel.querySelector('output')!;
  input.valueAsNumber = world.query(Position, Velocity).length;
  output.value = input.valueAsNumber.toLocaleString();

  const { setCount } = boidActions(world);
  input.addEventListener('input', () => {
    setCount(input.valueAsNumber);
    output.value = input.valueAsNumber.toLocaleString();
  });

  const fps = new Stats();
  fps.dom.style.pointerEvents = 'none';
  parent.append(panel, fps.dom);
  return fps;
}
