import { init, schedule, world } from './bodies';

init({ world });
setInterval(() => schedule({ world }), 1000 / 60);
