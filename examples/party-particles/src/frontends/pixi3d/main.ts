import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { particleActions } from '../../particles/actions';
import { createWorld } from '../../world';
import { mountControls } from '../controls';
import { floor } from '../viewport';
import { createScene } from './scene';
import { renderFrame } from './schedule';
import { PixiScene } from './traits';

const world = createWorld({ floor });
const scene = createScene();
world.add(PixiScene(scene));
particleActions(world).initialize();

const { ticker, view } = scene.app;
const root = document.getElementById('app')!;
root.append(view);
mountControls(world, root);
fpsActions(world).mount(root);
if (import.meta.env.DEV) createDevtools(world);

ticker.add(() => renderFrame(world, performance.now()));
