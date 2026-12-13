import { R, type World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Mass } from '../../bodies/traits';
import { Star } from '../../stars/traits';
import { Time } from '../../time/traits';
import { Frame, Pace, WebGPURenderer } from './traits';

// Simulated megayears per second of real time, from paused to faster than most machines can step
const speeds = [0, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25];

const readout = document.createElement('pre');

/** Shows the readout and the speed slider, and listens for the keys that change the view. */
export function mountPanel(world: World) {
  const panel = document.createElement('div');
  panel.className = 'panel';
  readout.className = 'readout';
  const speed = document.createElement('label');
  speed.className = 'speed';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(speeds.length - 1);
  slider.value = String(speeds.indexOf(world.get(Pace)!.speed));
  const label = document.createElement('output');
  speed.append('speed', slider, label);
  panel.append(readout, speed);
  document.body.appendChild(panel);

  function setSpeed() {
    const target = speeds[Number(slider.value)];
    world.set(Pace, { speed: target });
    label.textContent = target === 0 ? 'paused' : `${target} Myr/s`;
  }
  slider.addEventListener('input', setSpeed);
  setSpeed();

  window.addEventListener('keydown', (event) => {
    if (event.key === 'd') {
      // Dark matter is not shaded while hidden, so its sprites are stale when it is shown
      const { darkMatter } = world.get(WebGPURenderer)!.layers;
      darkMatter.visible = !darkMatter.visible;
      world.set(Frame, { stale: true });
    }
    if (event.key === 'h') panel.hidden = !panel.hidden;
  });
}

function format(mass: number) {
  const exponent = Math.floor(Math.log10(mass));
  return `${(mass / 10 ** exponent).toFixed(1)}×10^${exponent} M☉`;
}

export function updateReadout(world: World) {
  let stellarMass = 0;
  world
    .query(Mass, Star)
    .select(R(Mass))
    .eachTable(({ value }, { count }) => {
      let sum = 0;
      for (let row = 0; row < count; row++) sum += value[row];
      stellarMass += sum;
    });

  const lines = [
    `${(world.get(Time)!.elapsed / 1000).toFixed(2)} Gyr`,
    `running at  ${world.get(Pace)!.rate.toFixed(2)} Myr/s`,
    `stars       ${stellarMass > 0 ? format(stellarMass) : '-'}`,
  ];
  world.query(R(BlackHole)).each((hole) => {
    lines.push(`black hole  ${format(hole.mass)}`);
    lines.push(`feeding at  ${(hole.eddingtonRatio * 100).toPrecision(2)}% of Eddington`);
  });
  const darkMatter = world.get(WebGPURenderer)!.layers.darkMatter.visible ? 'hide' : 'show';
  lines.push('', `d           ${darkMatter} dark matter`);
  readout.textContent = lines.join('\n');
}
