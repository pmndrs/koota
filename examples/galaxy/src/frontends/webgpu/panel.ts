import type { Readout } from './readout';
import type { SendInput } from './view';

// Simulated megayears per second of real time, from paused to faster than most machines can step
const speeds = [0, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25];

/** Shows the readout and the speed slider, and listens for the keys that change the view. */
export function mountPanel(send: SendInput) {
  const panel = document.createElement('div');
  const readout = document.createElement('pre');
  panel.className = 'panel';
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
  const bar = document.createElement('div');
  bar.className = 'scale';
  bar.title = 'Scale at the center of the galaxy';
  panel.append(readout, speed, bar);
  document.body.appendChild(panel);

  function updateSpeed() {
    const target = speeds[Number(slider.value)];
    send({ type: 'speed', speed: target });
    label.textContent = target === 0 ? 'paused' : `${target} Myr/s`;
  }
  slider.addEventListener('input', updateSpeed);
  updateSpeed();

  window.addEventListener('keydown', (event) => {
    if (event.key === 'd') send({ type: 'darkMatter' });
    if (event.key === 'h') panel.hidden = !panel.hidden;
  });
  return ({ text, scale }: Readout) => {
    if (readout.textContent !== text) readout.textContent = text;
    if (!bar.style.width) bar.style.width = `${scale.width}px`;
    if (bar.textContent !== scale.label) bar.textContent = scale.label;
  };
}
