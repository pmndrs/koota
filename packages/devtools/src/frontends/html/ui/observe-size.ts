import { onShown } from './refresh';
import { onLeave } from './view';

/** Calls back when an element is on the page and whenever its size is another one. */
export function observeSize(elements: Element[], onSize: () => void) {
  const observer = new ResizeObserver(onSize);
  onShown(() => {
    for (const element of elements) observer.observe(element);
  });
  onLeave(() => observer.disconnect());
}
