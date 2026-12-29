import { h, listen } from './element';
import { getScale } from './get-scale';
import { listenToEscape } from './hotkeys';
import { PanelContext } from './panel-context';
import styles from './popover.module.css';
import { onShown } from './refresh';
import { type Child, place } from './view';

export interface PopoverProps {
  /** What has opened it, which a click on also has to close it. */
  anchor: Element;
  /** Puts it below the middle of the anchor, for a part of a drawing. It ends where a control does. */
  isCentered?: boolean;
  width: number;
  /** Returns to the step before this one. */
  onBack?: () => void;
  onClose: () => void;
}

/**
 * Lies over the panel at what has opened it, and can reach out of the panel. Escape goes back a step
 * or closes it, and a click or a scroll anywhere else closes it as well.
 */
export function Popover(props: PopoverProps, ...children: Child[]): undefined {
  const { anchor, isCentered, width, onBack, onClose } = props;
  const panel = PanelContext.get()!;
  const popover = h('div', { class: styles.popover, style: { width: `${width}px` } }, ...children);
  place(panel, popover);

  // Between the sides of the panel, and above the anchor when the window ends below it. It stays
  // there while a search leaves fewer rows, so that the field does not move away.
  onShown(() => {
    const from = panel.getBoundingClientRect();
    const to = anchor.getBoundingClientRect();
    const scale = getScale(panel);
    const end = isCentered ? to.left + to.width / 2 + (popover.offsetWidth * scale) / 2 : to.right;
    const left = (end - from.left) / scale - popover.offsetWidth;
    const room = panel.clientWidth - popover.offsetWidth;
    const height = (popover.offsetHeight + 4) * scale;
    const isAbove = to.bottom + height > window.innerHeight && to.top > height;
    const top = isAbove ? to.top - height : to.bottom + 4 * scale;
    popover.style.left = `${Math.max(4, Math.min(left, room - 4))}px`;
    popover.style.top = `${(top - from.top) / scale}px`;
  });

  listenToEscape(onBack ?? onClose);

  const leave = (e: Event) => {
    const target = e.target as Node;
    if (!popover.contains(target) && !anchor.contains(target)) onClose();
  };
  // Captured, so an app that stops its own events still closes it.
  listen(window, 'pointerdown', leave, { capture: true });
  listen(window, 'wheel', leave, { capture: true, passive: true });
}
