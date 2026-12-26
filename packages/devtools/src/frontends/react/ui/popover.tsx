import type { ReactNode } from 'react';
import { useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getScale } from './get-scale';
import { PanelContext } from './panel';
import styles from './popover.module.css';
import { useEscape } from './use-escape';

export interface PopoverProps {
  /** What has opened it, which a click on also has to close it. */
  anchor: Element;
  /** Puts it below the middle of the anchor, for a part of a drawing. It ends where a control does. */
  isCentered?: boolean;
  width: number;
  /** Returns to the step before this one. */
  onBack?: () => void;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Lies over the panel at what has opened it, and can reach out of the panel. Escape goes back a step
 * or closes it, and a click or a scroll anywhere else closes it as well.
 */
export function Popover(props: PopoverProps) {
  const { anchor, isCentered, width, onBack, onClose, children } = props;
  const panel = useContext(PanelContext);
  const ref = useRef<HTMLDivElement>(null);

  // Between the sides of the panel, and above the anchor when the window ends below it. It stays
  // there while a search leaves fewer rows, so that the field does not move away.
  useLayoutEffect(() => {
    if (!panel) return;
    const popover = ref.current!;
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
  }, [panel, anchor, isCentered]);

  useEscape(onBack ?? onClose);

  useEffect(() => {
    const leave = (e: Event) => {
      const target = e.target as Node;
      if (!ref.current!.contains(target) && !anchor.contains(target)) onClose();
    };
    // Captured, so an app that stops its own events still closes it.
    window.addEventListener('pointerdown', leave, true);
    window.addEventListener('wheel', leave, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', leave, true);
      window.removeEventListener('wheel', leave, true);
    };
  });

  if (!panel) return null;

  return createPortal(
    <div ref={ref} className={styles.popover} style={{ width }}>
      {children}
    </div>,
    panel
  );
}
