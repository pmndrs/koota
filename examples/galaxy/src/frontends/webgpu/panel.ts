import type { Readout } from './readout';
import type { SendInput } from './view';

// Simulated megayears per second of real time, from paused to faster than most machines can step
const speeds = [0, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25];

/** Keep the clock, camera distance and controls visible when the stats are folded. */
export function mountPanel(send: SendInput) {
  const panel = document.createElement('div');
  const summary = document.createElement('button');
  const readout = document.createElement('pre');
  panel.className = 'panel';
  summary.className = 'summary';
  summary.setAttribute('aria-label', 'Simulation stats');
  summary.setAttribute('aria-controls', 'stats');
  readout.id = 'stats';
  readout.className = 'readout';
  const speed = document.createElement('label');
  speed.className = 'speed';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(speeds.length - 1);
  slider.value = String(speeds.indexOf(1));
  const label = document.createElement('output');
  speed.append('speed', slider, label);
  const darkMatter = document.createElement('label');
  darkMatter.className = 'switch';
  const box = document.createElement('input');
  box.type = 'checkbox';
  darkMatter.append(box, 'dark matter');
  const bar = document.createElement('div');
  bar.className = 'scale';
  bar.title = 'Scale at the center of the galaxy';
  panel.append(summary, readout, speed, darkMatter, bar);
  document.body.appendChild(panel);

  const compact = window.matchMedia('(max-width: 600px), (max-height: 540px)');
  function expand(show: boolean) {
    readout.hidden = !show;
    summary.setAttribute('aria-expanded', String(show));
  }
  expand(!compact.matches);
  compact.addEventListener('change', () => expand(!compact.matches));
  summary.addEventListener('click', () => expand(readout.hasAttribute('hidden')));

  function updateSpeed() {
    const target = speeds[Number(slider.value)];
    send({ type: 'speed', speed: target });
    label.textContent = target === 0 ? 'paused' : `${target} Myr/s`;
  }
  slider.addEventListener('input', updateSpeed);
  updateSpeed();

  box.addEventListener('change', () => send({ type: 'darkMatter' }));
  window.addEventListener('keydown', (event) => {
    if (event.key === 'd') box.click();
    if (event.key === 'h') panel.hidden = !panel.hidden;
  });
  return ({ text, scale }: Readout) => {
    const split = text.indexOf('\n\n');
    const clock = text.slice(0, split);
    const stats = text.slice(split + 2);
    if (summary.textContent !== clock) summary.textContent = clock;
    if (readout.textContent !== stats) readout.textContent = stats;
    if (!bar.style.width) bar.style.width = `${scale.width}px`;
    if (bar.textContent !== scale.label) bar.textContent = scale.label;
  };
}
