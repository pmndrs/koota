import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { boidActions } from '../../boids/actions';
import { createWorld } from '../../world';
import { mountControls } from '../controls';
import { attachPointer } from '../pointer';
import { createScene } from './scene';
import { renderFrame } from './schedule';
import { PixiScene } from './traits';

const world = createWorld();
const scene = createScene(world);
world.add(PixiScene(scene));
boidActions(world).initialize();

const { ticker, view } = scene.app;
const root = document.getElementById('app')!;
root.append(view);
attachPointer(world, view);
mountControls(world, root);
fpsActions(world).mount(root);
if (import.meta.env.DEV) createDevtools(world);

ticker.add(() => renderFrame(world, performance.now()));
