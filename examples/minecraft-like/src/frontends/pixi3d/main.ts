import { fpsActions } from '@examples/fps';
import { createDevtools } from 'koota/devtools';
import { sceneActions } from '../../scene/actions';
import { createWorld } from '../../world';
import { attachKeyboard, attachPointer, attachWheel } from '../input';
import { loadBlockTextures, loadModels } from './assets';
import { attachBlocks } from './blocks/views';
import { attachCharacters } from './characters/views';
import { attachDebug } from './debug/views';
import { HandMotion } from './items/traits';
import { attachItems } from './items/views';
import { attachPicking } from './picking';
import { createScene } from './scene';
import { renderFrame } from './schedule';
import { PixiScene, SceneObject } from './traits';
import '../styles.css';

const [models, textures] = await Promise.all([loadModels(), loadBlockTextures()]);
const root = document.getElementById('root')!;
const scene = createScene(root, textures);

// Views follow the entities that enter the world, so they attach before it is populated.
const world = createWorld({ populate: false });
world.add(PixiScene(scene), HandMotion);
attachBlocks(world, scene.blocks.instances);
attachCharacters(world, models);
attachItems(world, models, textures);
world.onRemove(SceneObject, (entity) => entity.get(SceneObject)!.destroy({ children: true }));
if (new URLSearchParams(window.location.search).has('debug')) attachDebug(world, root);
sceneActions(world).initialize();

attachKeyboard(world);
// Picking runs before the swing, which the root starts on the same press.
attachPicking(world, scene.app.view);
attachPointer(world);
attachWheel(world);
fpsActions(world).mount(document.body);
if (import.meta.env.DEV) createDevtools(world);

scene.app.ticker.add(() => renderFrame(world, performance.now()));
