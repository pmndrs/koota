import { cx } from './cx';
import { h } from './element';
import { getScale } from './get-scale';
import { observeSize } from './observe-size';
import { PanelContext } from './panel-context';
import styles from './tooltip.module.css';
import { type Child, place } from './view';

interface TooltipProps {
  /** What it is about. */
  anchor: HTMLElement;
  /** Holds a text of several lines. */
  text?: boolean;
}

/** Says more about a part of the page. It lies over the panel, so no page or list cuts it off. */
export function Tooltip({ anchor, text }: TooltipProps, ...children: Child[]): undefined {
  const panel = PanelContext.get()!;
  const label = h('div', { class: cx(styles.tooltip, text && styles.text) }, ...children);

  // Centered below the anchor and kept between the sides of the panel, or above it when the window
  // ends there and it fits.
  const position = () => {
    const from = panel.getBoundingClientRect();
    const to = anchor.getBoundingClientRect();
    const scale = getScale(panel);
    const room = panel.clientWidth - label.offsetWidth;
    const center = (to.left + to.width / 2 - from.left) / scale - label.offsetWidth / 2;
    const edge = text ? 8 : 4;
    const left = Math.max(edge, Math.min(center, room - edge));
    const height = (label.offsetHeight + 4) * scale;
    const isAbove = to.bottom + height > window.innerHeight && to.top > height;
    const top = isAbove ? to.top - height : to.bottom + 4 * scale;
    label.style.left = `${left}px`;
    label.style.top = `${(top - from.top) / scale}px`;
  };

  place(panel, label);
  observeSize([anchor, label], position);
}
