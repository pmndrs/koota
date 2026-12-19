import {
  DARK_MATTER_COUNT,
  GAS_COUNT,
  MAX_DARK_MATTER_COUNT,
  MAX_GAS_COUNT,
} from '../../halo/config';
import { mountHoleControls } from './hole-controls';
import type { Readout } from './readout';
import type { SendInput } from './view';

/** Keep the clock and camera distance visible while the menu is folded. */
export function mountPanel(send: SendInput) {
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = `
    <section class="menu" aria-label="Simulation">
      <button class="summary" aria-label="Simulation menu" aria-controls="details"></button>
      <div id="details">
        <div role="tablist" aria-label="Simulation">
          <button role="tab" id="stats-tab" aria-controls="stats" aria-keyshortcuts="1" title="Stats (1)">
            Stats
          </button>
          <button role="tab" id="controls-tab" aria-controls="controls" aria-keyshortcuts="2" title="Controls (2)">
            Controls
          </button>
        </div>
        <pre id="stats" role="tabpanel" aria-labelledby="stats-tab" tabindex="0"></pre>
        <div id="controls" role="tabpanel" aria-labelledby="controls-tab">
          <div class="populations">
            <div class="slider">
              <label for="speed">speed</label>
              <output for="speed"></output>
              <input id="speed" type="range" />
              <span class="track" aria-hidden="true"></span>
            </div>
            <div class="slider">
              <label for="gas">gas particles</label>
              <span id="gas-mass"></span>
              <output for="gas"></output>
              <input id="gas" type="range" aria-describedby="gas-mass" />
              <span class="track" aria-hidden="true"></span>
            </div>
            <div class="slider">
              <label for="halo">dark matter</label>
              <span id="halo-mass"></span>
              <output for="halo"></output>
              <input id="halo" type="range" aria-describedby="halo-mass" />
              <span class="track" aria-hidden="true"></span>
            </div>
            <div class="options">
              <label><input type="checkbox" aria-keyshortcuts="d" />show dark matter</label>
              <button>reset counts</button>
            </div>
          </div>
          <section class="holes" aria-label="Black holes"></section>
        </div>
      </div>
    </section>
  `;
  const summary = panel.querySelector<HTMLButtonElement>('.summary')!;
  const box = panel.querySelector<HTMLInputElement>('[type="checkbox"]')!;
  const details = panel.querySelector<HTMLElement>('#details')!;
  const readout = panel.querySelector('pre')!;
  const tabs = panel.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  function select(index: number) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panel.querySelector<HTMLElement>('#' + tab.getAttribute('aria-controls'))!.hidden = i !== index;
    });
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', (event) => {
      let next = 1 - index;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = 1;
      else if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      select(next);
      tabs[next].focus();
    });
  });
  select(0);

  const compact = window.matchMedia('(max-width: 600px), (max-height: 540px)');
  function expand(show: boolean) {
    details.hidden = !show;
    summary.setAttribute('aria-expanded', String(show));
  }
  expand(!compact.matches);
  compact.addEventListener('change', () => expand(!compact.matches));
  summary.addEventListener('click', () => expand(details.hasAttribute('hidden')));

  box.addEventListener('change', () => send({ type: 'darkMatter' }));
  window.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (event.key === 'h') panel.hidden = !panel.hidden;
    if (event.key === 'd') box.click();
    if (event.key === '1' || event.key === '2') {
      panel.hidden = false;
      expand(true);
      const index = Number(event.key) - 1;
      select(index);
      tabs[index].focus();
    }
  });

  const updateCounts = mountControls(panel, box, send);
  const updateHoles = mountHoleControls(panel, (input) => {
    send(input);
    if (input.type === 'spawn' && compact.matches) expand(false);
  });
  const updateScale = mountScale(panel, send);
  document.body.appendChild(panel);
  return (data: Readout) => {
    const split = data.text.indexOf('\n\n');
    const clock = data.text.slice(0, split);
    const stats = data.text.slice(split + 2);
    if (summary.textContent !== clock) summary.textContent = clock;
    if (readout.textContent !== stats) readout.textContent = stats;
    updateCounts(data);
    updateHoles(data);
    updateScale(data.scale);
  };
}

function mountControls(panel: HTMLElement, box: HTMLInputElement, send: SendInput) {
  const speeds = [0, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25];
  const speed = panel.querySelector<HTMLInputElement>('#speed')!;
  const gas = panel.querySelector<HTMLInputElement>('#gas')!;
  const halo = panel.querySelector<HTMLInputElement>('#halo')!;
  const gasMass = panel.querySelector('#gas-mass')!;
  const haloMass = panel.querySelector('#halo-mass')!;
  gas.max = String(MAX_GAS_COUNT);
  halo.max = String(MAX_DARK_MATTER_COUNT);
  speed.max = String(speeds.length - 1);
  speed.valueAsNumber = speeds.indexOf(1);

  function display(input: HTMLInputElement, label: string) {
    input.parentElement!.style.setProperty(
      '--level',
      `${(100 * input.valueAsNumber) / Math.max(1, Number(input.max))}%`
    );
    input.setAttribute('aria-valuetext', label);
    panel.querySelector<HTMLOutputElement>(`output[for="${input.id}"]`)!.value = label;
  }
  function updateSpeed() {
    const target = speeds[speed.valueAsNumber];
    send({ type: 'speed', speed: target });
    display(speed, target === 0 ? 'paused' : `${target} Myr/s`);
  }
  speed.addEventListener('input', updateSpeed);
  updateSpeed();

  function showCount(input: HTMLInputElement, count: number) {
    input.valueAsNumber = count;
    display(input, input.valueAsNumber.toLocaleString('en-US'));
  }
  showCount(gas, GAS_COUNT);
  showCount(halo, DARK_MATTER_COUNT);
  let edit = 0;
  gas.addEventListener('input', () => {
    showCount(gas, gas.valueAsNumber);
    send({ type: 'particles', counts: { gas: gas.valueAsNumber }, edit: ++edit });
  });
  halo.addEventListener('input', () => {
    if (!box.checked) box.click();
    showCount(halo, halo.valueAsNumber);
    send({ type: 'particles', counts: { darkMatter: halo.valueAsNumber }, edit: ++edit });
  });
  panel.querySelector('.options button')!.addEventListener('click', () => {
    showCount(gas, GAS_COUNT);
    showCount(halo, DARK_MATTER_COUNT);
    send({
      type: 'particles',
      counts: { gas: gas.valueAsNumber, darkMatter: halo.valueAsNumber },
      edit: ++edit,
    });
  });

  return (data: Readout) => {
    if (gasMass.textContent !== data.gasMass) gasMass.textContent = data.gasMass;
    if (haloMass.textContent !== data.darkMatterMass) haloMass.textContent = data.darkMatterMass;
    // Keep showing the measured mass during a drag, but never undo newer input.
    if (data.edit !== edit) return;
    const room = MAX_GAS_COUNT - data.starCount;
    if (gas.valueAsNumber !== data.gasCount || Number(gas.max) !== room) {
      gas.max = String(room);
      showCount(gas, data.gasCount);
    }
    if (halo.valueAsNumber !== data.darkMatterCount) showCount(halo, data.darkMatterCount);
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
      bar.style.setProperty('--level', `${level * 100}%`);
      bar.setAttribute('aria-valuenow', String(Math.round(level * 100)));
    }
  };
}
