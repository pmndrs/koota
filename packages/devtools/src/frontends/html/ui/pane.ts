import { h } from './element';
import { getScale } from './get-scale';
import styles from './pane.module.css';
import { trackDrag } from './track-drag';
import { append, type Child, createContext, type Live, map, place } from './view';

/** The element that a page is on, for the sheets over it. */
export const PaneContext = createContext<HTMLElement | null>(null);

interface SplitProps {
  /** How wide the page is. Without a width it has what the pane beside it leaves over. */
  width: () => number | null;
  /** The least that a drag leaves of it. */
  minWidth: () => number;
  /** Hears how wide a drag of the divider makes the page, and at its end that it is done. */
  onResize: (width: number | null, isDone: boolean) => void;
}

/** The panes of the panel, with what divides them. Null while there is room for one page only. */
const SplitContext = createContext<{ element: HTMLElement; divide: () => Child } | null>(null);

/** Whether another pane fits beside the page. */
export function getIsSplit(): boolean {
  return SplitContext.get() !== null;
}

/** The line between the page and the pane beside it. A double click puts it back where it was. */
function Divider(page: HTMLElement, onResize: SplitProps['onResize']): HTMLElement {
  return h('div', {
    class: styles.divider,
    role: 'separator',
    'aria-label': 'Divider',
    onpointerdown: (e) => {
      const width = page.offsetWidth;
      const scale = getScale(page);
      trackDrag(e, {
        onMove: (x) => onResize(width + x / scale, false),
        // The pointer can go on where neither pane has more room to give.
        onEnd: () => onResize(page.offsetWidth, true),
      });
    },
    ondblclick: () => onResize(null, true),
  });
}

/** A pane beside the page, which has half of the room or less until the line between them is moved. */
export function SidePane(side: Live<'half' | 'part'>, build: () => Child): HTMLElement {
  const pane = h('div', { class: map(side, (side) => `${styles.pane} ${styles[side]}`) });
  PaneContext.give(pane, () => append(pane, build(), SplitContext.get()?.divide()));
  return pane;
}

/** A page with room for a `SidePane`, each with a line of its own in the header. */
export function Split(
  { width, minWidth, onResize }: SplitProps,
  page: () => Child,
  side: () => Child
): HTMLElement {
  const getSide = map(width, (width) =>
    width === null ? undefined : `clamp(200px, 100% - ${width}px, 100% - ${minWidth()}px)`
  );
  const pane = h('div', { class: styles.pane });
  // In here before its page, which can put a pane after it.
  const split = h('div', { class: styles.split, style: { '--side': getSide } }, pane);
  const divide = () => Divider(pane, onResize);
  SplitContext.give({ element: split, divide }, () => {
    PaneContext.give(pane, () => append(pane, page()));
    append(split, side());
  });
  return split;
}

/** What a drawing tells of a part that was picked in it, beside the drawing. */
export function Aside(build: () => Child): undefined {
  const split = SplitContext.get();
  if (split) place(split.element, SidePane('part', build));
}
