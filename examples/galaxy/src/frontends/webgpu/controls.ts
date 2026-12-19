import type { SendInput } from './view';

export function attachCameraControls(canvas: HTMLCanvasElement, send: SendInput) {
  let zooming = 0;
  function setZoomDirection(direction: number) {
    zooming = direction;
    send({ type: 'zoomDirection', direction });
  }
  // Track each finger separately so lifting one continues the drag from the other.
  const held = new Map<number, { x: number; y: number }>();
  function spread() {
    const [a, b] = [...held.values()];
    return Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1);
  }
  canvas.addEventListener('pointerdown', (event) => {
    // The first finger down is alone, so any other still held missed its release
    if (event.isPrimary) held.clear();
    held.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.setPointerCapture(event.pointerId);
  });
  function release(event: PointerEvent) {
    held.delete(event.pointerId);
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);
  canvas.addEventListener('pointermove', (event) => {
    const pointer = held.get(event.pointerId);
    if (!pointer) return;
    const before = held.size === 2 ? spread() : 0;
    const x = pointer.x - event.clientX;
    const y = pointer.y - event.clientY;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (held.size === 2) {
      // Zoom by the ratio between the previous and current finger separation.
      send({ type: 'zoom', amount: Math.log(before / spread()) });
    } else if (held.size === 1) {
      // A drag across the canvas's height turns the camera once around
      const scale = (2 * Math.PI) / canvas.clientHeight;
      send({ type: 'turn', theta: x * scale, phi: y * scale });
    }
  });
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      send({ type: 'zoom', amount: event.deltaY * 0.002 });
    },
    { passive: false }
  );
  // Leave arrow keys to a focused slider or the scrolling stats.
  const arrows: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 };
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (
        event.target instanceof Element &&
        event.target.closest('input, select, textarea, [contenteditable]')
      )
        return;
      event.preventDefault();
      if (!event.repeat) send({ type: 'cycleFocus', direction: event.key === 'ArrowLeft' ? -1 : 1 });
      return;
    }
    if (!(event.key in arrows)) return;
    if (event.target instanceof Element && event.target.closest('[role="tabpanel"]')) return;
    event.preventDefault();
    setZoomDirection(arrows[event.key]);
  });
  window.addEventListener('keyup', (event) => {
    if (arrows[event.key] === zooming) setZoomDirection(0);
  });
  window.addEventListener('blur', () => {
    held.clear();
    setZoomDirection(0);
  });
}
