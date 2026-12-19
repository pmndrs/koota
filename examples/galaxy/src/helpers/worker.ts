import { assist } from './jobs';

self.onmessage = ({ data }) => assist(data);
self.postMessage('ready');
