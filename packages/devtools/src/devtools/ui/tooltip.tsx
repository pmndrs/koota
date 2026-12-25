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
  children: ReactNode;
}

/** The name of a control. It lies over the panel, so no page or list cuts it off. */
export function Tooltip({ anchor, now, children }: TooltipProps) {
  const panel = useContext(PanelContext);
  const ref = useRef<HTMLSpanElement>(null);

  // Centered below the control and kept between the sides of the panel, or above it when the
  // window ends there. The panel can be zoomed, and its own pixels are what a style is in.
  useLayoutEffect(() => {
    if (!panel) return;
    const label = ref.current!;
    const from = panel.getBoundingClientRect();
    const to = anchor.getBoundingClientRect();
    const zoom = from.width / panel.offsetWidth;
    const left = (to.left + to.width / 2 - from.left) / zoom - label.offsetWidth / 2;
    const height = (label.offsetHeight + 4) * zoom;
    const top = to.bottom + height > window.innerHeight ? to.top - height : to.bottom + 4 * zoom;
    label.style.left = `${Math.max(4, Math.min(left, panel.clientWidth - label.offsetWidth - 4))}px`;
    label.style.top = `${(top - from.top) / zoom}px`;
  });

  if (!panel) return null;

  return createPortal(
    <span ref={ref} className={cx(styles.tooltip, now && styles.now)}>
      {children}
    </span>,
    panel
  );
}
