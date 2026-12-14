import { help } from './pool';

self.onmessage = ({ data }) => help(data);
self.postMessage('ready');
