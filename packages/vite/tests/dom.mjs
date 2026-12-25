import { JSDOM } from 'jsdom';

// Give a bundled client a document to render into.
const { window } = new JSDOM('<body></body>', { url: 'http://localhost' });
for (const key of Object.getOwnPropertyNames(window)) {
  if (!(key in globalThis)) globalThis[key] = window[key];
}
