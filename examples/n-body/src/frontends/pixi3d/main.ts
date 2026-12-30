import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { bodyActions } from '../../bodies/actions';
import { createWorld } from '../../world';
import { attachPointer } from '../pointer';
import { createScene } from './scene';
import { renderFrame } from './schedule';
import { attachBodies } from './views';

const world = createWorld();
const scene = createScene();
attachBodies(world, scene);
bodyActions(world).initialize();

const { ticker, view } = scene.app;
const root = document.getElementById('app')!;
root.append(view);
attachPointer(world, view);
fpsActions(world).mount(root);
if (import.meta.env.DEV) createDevtools(world);

ticker.add(() => renderFrame(world, performance.now()));
