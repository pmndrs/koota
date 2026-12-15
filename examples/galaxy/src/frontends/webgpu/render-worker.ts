import { startView } from './view';

self.onmessage = async ({ data: canvas }: MessageEvent<OffscreenCanvas>) => {
  try {
    const send = await startView(canvas, (data) => self.postMessage(data));
    self.onmessage = ({ data }) => send(data);
    self.postMessage(true);
  } catch {
    // The page can still render if WebGPU is only available on the main thread.
    self.postMessage(false);
  }
};
