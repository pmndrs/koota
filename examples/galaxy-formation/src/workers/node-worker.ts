import { parentPort } from 'node:worker_threads';
import { help } from './pool';

parentPort!.on('message', help);
