import { attachCameraControls } from './controls';
import { mountPanel } from './panel';
import type { SendInput } from './view';

let canvas = document.createElement('canvas');
document.getElementById('app')!.appendChild(canvas);

function report(text: string) {
  readout.textContent = text;
}

async function connect(): Promise<SendInput> {
  if (canvas.transferControlToOffscreen) {
    const worker = new Worker(new URL('./render-worker.ts', import.meta.url), { type: 'module' });
    const offscreen = canvas.transferControlToOffscreen();
    const ready = await new Promise<boolean>((resolve) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = () => resolve(false);
      worker.postMessage(offscreen, [offscreen]);
    });
    if (ready) {
      worker.onerror = null;
      worker.onmessage = ({ data }) => report(data);
      return (input) => worker.postMessage(input);
    }
    worker.terminate();
    // A transferred canvas cannot acquire another context.
    const replacement = document.createElement('canvas');
    canvas.replaceWith(replacement);
    canvas = replacement;
  }

  const { startView } = await import('./view');
  return startView(canvas, report);
}

const send = await connect();
const readout = mountPanel(send);
attachCameraControls(canvas, send);

function resize() {
  send({
    type: 'resize',
    width: Math.max(canvas.clientWidth, 1),
    height: Math.max(canvas.clientHeight, 1),
    ratio: Math.min(window.devicePixelRatio, 2),
  });
}
resize();
window.addEventListener('resize', resize);

function visibility() {
  send({ type: 'visibility', hidden: document.hidden });
}
visibility();
document.addEventListener('visibilitychange', visibility);
