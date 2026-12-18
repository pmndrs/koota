import { actions, CONFIG, simulate, world } from './flock';

const { spawnBoid } = actions(world);
for (let i = 0; i < CONFIG.initialCount; i++) spawnBoid();
setInterval(() => simulate({ world }), 1000 / 60);
