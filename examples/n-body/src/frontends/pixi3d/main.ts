import { fpsActions } from '@examples/fps';
import { bodyActions } from '../../bodies/actions';
import { createWorld } from '../../world';
import { attachPointer } from '../pointer';
import { createScene } from './scene';
import { renderFrame } from './schedule';
import { PixiScene } from './traits';

const world = createWorld();
const scene = createScene();
world.add(PixiScene(scene));
bodyActions(world).initialize();

const { ticker, view } = scene.app;
const root = document.getElementById('app')!;
root.append(view);
attachPointer(world, view);
fpsActions(world).mount(root);

ticker.add(() => renderFrame(world, performance.now()));
