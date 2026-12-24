import { mass } from './format';
import type { SendInput } from './view';

/** Aim on the sky, then hold the position still while the pointer scrubs logarithmic mass. */
export function mountPlacement(
  panel: HTMLElement,
  trigger: HTMLButtonElement,
  mode: HTMLSelectElement,
  send: SendInput
) {
  const tool = document.createElement('dialog');
  tool.className = 'placement';
  tool.setAttribute('aria-label', 'Place black hole');
  tool.innerHTML = `
    <div class="aim" autofocus tabindex="0" aria-label="Move with arrows, size with plus or minus, place with Enter">
      <span class="shadow"></span>
      <output aria-label="Black hole mass"></output>
    </div>
    <span class="hint">Drag to grow · release to spawn</span>
    <button>cancel</button>
  `;
  panel.append(tool);
  const aim = tool.querySelector<HTMLElement>('.aim')!;
  const label = tool.querySelector('output')!;
  const cancel = tool.querySelector('button')!;
  let x = 0,
    y = 0;
  let exponent = 5;
  let drag: { id: number; start: number } | undefined;

  function solarMasses() {
    return Number((10 ** exponent).toPrecision(3));
  }

  function preview(left: number, top: number, value: number) {
    x = Math.max(0, Math.min(innerWidth, left));
    y = Math.max(0, Math.min(innerHeight, top));
    exponent = Math.max(5, Math.min(9, value));
    const diameter = 14 + 14 * (exponent - 5);
    aim.style.setProperty('--x', x + 'px');
    aim.style.setProperty('--y', y + 'px');
    aim.style.setProperty('--diameter', diameter + 'px');
    aim.style.setProperty('--level', (exponent - 5) * 25 + '%');
    aim.classList.toggle('below', y < diameter / 2 + 56);
    aim.classList.toggle('near-top', y < 148);
    const text = mass(solarMasses());
    if (label.value !== text) label.value = text;
  }

  function finish(place = false) {
    if (!tool.open) return;
    drag = undefined;
    if (place) {
      send({
        type: 'spawn',
        x: x / innerWidth,
        y: y / innerHeight,
        mass: solarMasses(),
        infall: mode.value === 'infall',
      });
    }
    tool.close();
    send({ type: 'placing', active: false });
  }

  trigger.addEventListener('click', (event) => {
    tool.showModal();
    send({ type: 'placing', active: true });
    preview(
      event.detail ? event.clientX : innerWidth * 0.65,
      event.detail ? event.clientY : innerHeight / 2,
      5
    );
  });
  // WebKit can send a synthetic click to the control revealed beneath a released touch.
  tool.addEventListener(
    'touchstart',
    (event) => {
      if (event.target !== cancel) event.preventDefault();
    },
    { passive: false }
  );
  tool.addEventListener('pointerdown', (event) => {
    if (event.target === cancel || event.button !== 0) return;
    if (!event.isPrimary || drag) return finish();
    tool.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, start: exponent };
    preview(event.clientX, event.clientY, exponent);
  });

  function scrub(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return;
    // Drag away in any direction to grow, then back to shrink. Ignore small tap movements.
    const distance = Math.hypot(event.clientX - x, event.clientY - y);
    const pixels = Math.min(96, innerWidth / 8, innerHeight / 8);
    preview(x, y, drag.start + (distance < 4 ? 0 : distance / pixels));
  }
  tool.addEventListener('pointermove', (event) => {
    if (drag) scrub(event);
    else if (event.isPrimary && event.target !== cancel)
      preview(event.clientX, event.clientY, exponent);
  });
  tool.addEventListener('pointerup', (event) => {
    if (event.pointerId !== drag?.id) return;
    scrub(event);
    finish(true);
  });
  function abort(event: PointerEvent) {
    if (event.pointerId === drag?.id) finish();
  }
  tool.addEventListener('pointercancel', abort);
  tool.addEventListener('lostpointercapture', abort);
  cancel.addEventListener('click', () => finish());
  tool.addEventListener('cancel', () => finish());
  tool.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    finish();
  });
  window.addEventListener('blur', () => finish());
  window.addEventListener('resize', () => finish());
  tool.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') return finish();
    if (event.target === cancel || drag || event.metaKey || event.ctrlKey) return;
    const step = event.shiftKey ? 1 : 10;
    switch (event.key) {
      case 'ArrowLeft':
        preview(x - step, y, exponent);
        break;
      case 'ArrowRight':
        preview(x + step, y, exponent);
        break;
      case 'ArrowUp':
        preview(x, y - step, exponent);
        break;
      case 'ArrowDown':
        preview(x, y + step, exponent);
        break;
      case '=':
      case '+':
        preview(x, y, exponent + 0.1);
        break;
      case '-':
        preview(x, y, exponent - 0.1);
        break;
      case 'Enter':
      case ' ':
        finish(true);
        break;
      default:
        return;
    }
    event.preventDefault();
  });
}
