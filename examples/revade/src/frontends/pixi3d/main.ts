import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { Application } from 'pixi.js';
import { Camera } from 'pixi3d/pixi7';
import { playerActions } from '../../player/actions';
import { createWorld } from '../../world';
import { attachKeyboard } from '../keyboard';
import { renderFrame } from './schedule';
import { attachViews } from './views';
import '../styles.css';

const root = document.getElementById('root')!;
const app = new Application<HTMLCanvasElement>({
  antialias: true,
  autoDensity: true,
  backgroundColor: '#111',
  resizeTo: root,
  resolution: Math.min(window.devicePixelRatio, 2),
});
app.view.style.display = 'block';
root.append(app.view);

Camera.main.position.z = 50;
Camera.main.fieldOfView = 50;
Camera.main.far = 2000;

const world = createWorld();
attachViews(world, app.stage);
playerActions(world).spawn();
attachKeyboard(world, window);
fpsActions(world).mount(document.body);
if (import.meta.env.DEV) createDevtools(world);

app.ticker.add(() => renderFrame(world, performance.now()));
