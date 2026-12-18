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
  panel.append(summary, readout, speed, darkMatter);
  const updateScale = mountScale(panel, send);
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
    updateScale(scale);
  };
}

function mountScale(panel: HTMLElement, send: SendInput) {
  const bar = document.createElement('div');
  bar.className = 'scale';
  bar.title = 'Drag left to zoom out or right to zoom in';
  bar.tabIndex = 0;
  bar.setAttribute('role', 'slider');
  bar.setAttribute('aria-label', 'Zoom');
  panel.appendChild(bar);

  let level = 0;
  let x = 0;
  let target = 0;
  // Start anywhere on the ruler without jumping to the point under the finger.
  bar.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    bar.setPointerCapture(event.pointerId);
    x = event.clientX;
    target = level;
  });
  bar.addEventListener('pointermove', (event) => {
    if (!event.isPrimary || !bar.hasPointerCapture(event.pointerId)) return;
    target = Math.min(1, Math.max(0, target + (event.clientX - x) / bar.clientWidth));
    x = event.clientX;
    send({ type: 'zoomTo', level: target });
  });
  bar.addEventListener('keydown', (event) => {
    if (event.key === 'Home') send({ type: 'zoomTo', level: 0 });
    else if (event.key === 'End') send({ type: 'zoomTo', level: 1 });
    else if (event.key === 'ArrowLeft') send({ type: 'zoom', amount: 0.2 });
    else if (event.key === 'ArrowRight') send({ type: 'zoom', amount: -0.2 });
    else return;
    event.preventDefault();
  });

  return ({ width, label, zoom }: Readout['scale']) => {
    if (!bar.style.width) bar.style.width = `${width}px`;
    if (bar.textContent !== label) {
      bar.textContent = label;
      bar.setAttribute('aria-valuetext', label);
    }
    if (level !== zoom) {
      level = zoom;
      bar.style.setProperty('--zoom', `${level * 100}%`);
      bar.setAttribute('aria-valuenow', String(Math.round(level * 100)));
    }
  };
}
