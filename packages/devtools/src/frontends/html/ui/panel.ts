import { cx } from './cx';
import { h } from './element';
import { CornerIcon } from './icons';
import { PaneContext } from './pane';
import styles from './panel.module.css';
import theme from './theme.module.css';
import { Tooltips } from './tooltips';
import { trackDrag } from './track-drag';
import { append, type Child, createContext, map, when } from './view';

/** The element of the panel, for what can lie anywhere over it. */
export const PanelContext = createContext<HTMLElement | null>(null);

/** Keeps what is typed in the panel from the app, which may steer by the same keys. */
function keepTyping(e: KeyboardEvent) {
  if (!(e.target instanceof HTMLInputElement)) return;
  if (e.key !== 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey) e.stopPropagation();
}

interface Position {
  x: number;
  y: number;
}

interface Size {
  width: number;
  height: number;
}

interface PanelProps {
  defaultPosition: Position;
  /** Hears where a drag has left the panel. */
  onMoved: (position: Position) => void;
  isOpen: () => boolean;
  scale: () => number;
  /** How large it is while it is open, unless the window has less room. */
  size: () => Size;
  /** Hears what a drag of the corner asks for, and at its end that it is done. */
  onResize: (size: Size, isDone: boolean) => void;
}

/**
 * The floating window. It owns its position. The header sits in the bar that drags it, and is all
 * that is left of it while it is closed.
 */
export function Panel(props: PanelProps, header: () => Child, build: () => Child): HTMLElement {
  const { defaultPosition, onMoved, isOpen, scale, size, onResize } = props;
  let position = defaultPosition;
  const moveTo = (next: Position) => {
    position = next;
    root.style.setProperty('--x', `${next.x}px`);
    root.style.setProperty('--y', `${next.y}px`);
  };

  const startDrag = (e: PointerEvent & { currentTarget: HTMLElement }) => {
    // Where the panel shows, which the edge of the window may have moved.
    const { left, top } = panel.getBoundingClientRect();
    trackDrag(e, {
      onMove: (x, y) => moveTo({ x: left + x, y: top + y }),
      onEnd: () => onMoved(position),
    });
  };

  const startResize = (e: PointerEvent & { currentTarget: HTMLElement }) => {
    const { left, top, width, height } = panel.getBoundingClientRect();
    let next = size();
    trackDrag(e, {
      onMove: (x, y) => {
        // The other corner stays where it shows, so the panel ends where the window does.
        moveTo({ x: left, y: top });
        next = {
          width: Math.min(width + x, window.innerWidth - left) / scale(),
          height: Math.min(height + y, window.innerHeight - top) / scale(),
        };
        onResize(next, false);
      },
      onEnd: () => {
        onMoved(position);
        onResize(next, true);
      },
    });
  };

  const panel = h('div', { class: styles.panel });
  const root = h(
    'div',
    {
      class: cx(theme.theme, styles.root, { [styles.closed]: map(isOpen, (isOpen) => !isOpen) }),
      style: {
        '--scale': scale,
        '--own-width': () => `${size().width}px`,
        '--own-height': () => `${size().height}px`,
      },
      'data-koota-devtools-root': '',
      onkeydown: keepTyping,
      // Firefox would drag the text of a page that is selected in place of the panel.
      ondragstart: (e: DragEvent) => e.preventDefault(),
    },
    panel
  );
  moveTo(position);

  const fill = () => [
    h('div', { class: styles.header, onpointerdown: startDrag }, header()),
    when(isOpen, () => [
      build(),
      h(
        'div',
        {
          class: styles.corner,
          'aria-label': 'Resize',
          onpointerdown: startResize,
          ondblclick: () => onResize({ width: 0, height: 0 }, true),
        },
        CornerIcon()
      ),
    ]),
    Tooltips(panel),
  ];
  append(
    panel,
    PanelContext.give(panel, () => PaneContext.give(panel, fill))
  );
  return root;
}
