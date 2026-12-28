import { act, batch } from './refresh';

interface Drag {
  /** How far the pointer is from where it was pressed. */
  onMove: (x: number, y: number) => void;
  /** How fast it went down when it was let go, in pixels per millisecond. */
  onEnd?: (speed: number) => void;
}

/**
 * Follows the pointer from where it was pressed on an element until it is let go. A press on a
 * button in there is a click until it has moved. The capture then takes the click from it. A drag
 * ends without a word when the element leaves the page, where it has no size to go by.
 */
export function trackDrag(e: PointerEvent & { currentTarget: HTMLElement }, { onMove, onEnd }: Drag) {
  if (e.button !== 0) return;
  const element = e.currentTarget;
  const { pointerId, clientX, clientY } = e;
  let recent: { time: number; y: number }[] = [];

  /** Leaves the last moment of the way, so that one who stops first does not fling. */
  const addPoint = ({ timeStamp: time, clientY: y }: PointerEvent) => {
    recent = [...recent.filter((point) => time - point.time < 100), { time, y }];
  };

  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (!element.isConnected) return stop();
    const [x, y] = [e.clientX - clientX, e.clientY - clientY];
    if (!element.hasPointerCapture(pointerId)) {
      if (Math.hypot(x, y) < 4) return;
      element.setPointerCapture(pointerId);
    }
    addPoint(e);
    batch(() => onMove(x, y));
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    stop();
    if (recent.length === 0 || !element.isConnected) return;
    if (e.type === 'pointerup') addPoint(e);
    const [first, last] = [recent[0], recent[recent.length - 1]];
    act(() => onEnd?.((last.y - first.y) / Math.max(1, last.time - first.time)));
  };

  // The pointer can leave a small element before it has moved far enough to be captured.
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
