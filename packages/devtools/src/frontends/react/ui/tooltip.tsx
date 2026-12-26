import type { ReactNode } from 'react';
import { useContext, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';
import { PanelContext } from './panel';
import styles from './tooltip.module.css';

interface TooltipProps {
  /** The control it names. */
  anchor: HTMLElement;
  /** Shows without waiting for the mouse to rest. */
  now?: boolean;
  /** Holds a text of several lines, as wide as what is on the page. */
  text?: boolean;
  children: ReactNode;
}

/** The name of a control. It lies over the panel, so no page or list cuts it off. */
export function Tooltip({ anchor, now, text, children }: TooltipProps) {
  const panel = useContext(PanelContext);
  const ref = useRef<HTMLDivElement>(null);

  // Centered below the control and kept between the sides of the panel, or above it when the
  // window ends there and it fits. The panel can be zoomed, and its own pixels are what a style is in.
  useLayoutEffect(() => {
    if (!panel) return;
    const label = ref.current!;
    const from = panel.getBoundingClientRect();
    const to = anchor.getBoundingClientRect();
    const zoom = from.width / panel.offsetWidth;
    const room = panel.clientWidth - label.offsetWidth;
    const center = (to.left + to.width / 2 - from.left) / zoom - label.offsetWidth / 2;
    const left = text ? room / 2 : Math.max(4, Math.min(center, room - 4));
    const height = (label.offsetHeight + 4) * zoom;
    const isAbove = to.bottom + height > window.innerHeight && to.top > height;
    const top = isAbove ? to.top - height : to.bottom + 4 * zoom;
    label.style.left = `${left}px`;
    label.style.top = `${(top - from.top) / zoom}px`;
  });

  if (!panel) return null;

  return createPortal(
    <div ref={ref} className={cx(styles.tooltip, now && styles.now, text && styles.text)}>
      {children}
    </div>,
    panel
  );
}
