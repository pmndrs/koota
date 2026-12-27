import { h } from './element';
import styles from './pane.module.css';
import { append, type Child, createContext, type Live, map, place } from './view';

/** The element that a page is on, for the sheets over it. */
export const PaneContext = createContext<HTMLElement | null>(null);

/** The panes of the panel. Null while there is room for one page only. */
const SplitContext = createContext<HTMLElement | null>(null);

/** Whether another pane fits beside the page. */
export function getIsSplit(): boolean {
  return SplitContext.get() !== null;
}

/** A pane beside the page, which has half of the room or less. */
export function SidePane(side: Live<'half' | 'part'>, build: () => Child): HTMLElement {
  const pane = h('div', { class: map(side, (side) => `${styles.pane} ${styles[side]}`) });
  PaneContext.give(pane, () => append(pane, build()));
  return pane;
}

/** A page with room for a `SidePane`, each with a line of its own in the header. */
export function Split(page: () => Child, side: () => Child): HTMLElement {
  const pane = h('div', { class: styles.pane });
  // In here before its page, which can put a pane after it.
  const split = h('div', { class: styles.split }, pane);
  SplitContext.give(split, () => {
    PaneContext.give(pane, () => append(pane, page()));
    append(split, side());
  });
  return split;
}

/** What a drawing tells of a part that was picked in it, beside the drawing. */
export function Aside(build: () => Child): undefined {
  const split = SplitContext.get();
  if (split) place(split, SidePane('part', build));
}
