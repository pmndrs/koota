import { parentPort } from 'node:worker_threads';
import { assist } from './jobs';

parentPort!.on('message', assist);
