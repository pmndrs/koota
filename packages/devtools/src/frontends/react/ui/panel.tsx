import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent,
  ReactNode,
} from 'react';
import { createContext, useState } from 'react';
import { cx } from './cx';
import { CornerIcon } from './icons';
import { PaneContext } from './pane';
import styles from './panel.module.css';
import theme from './theme.module.css';
import { trackDrag } from './track-drag';
import { useTooltips } from './use-tooltips';

/** The element of the panel, for what can lie anywhere over it. */
export const PanelContext = createContext<HTMLDivElement | null>(null);

/** Keeps what is typed in the panel from the app, which may steer by the same keys. */
function keepTyping(e: ReactKeyboardEvent) {
  if (!(e.target instanceof HTMLInputElement)) return;
  if (e.key !== 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey) e.stopPropagation();
}

interface Size {
  width: number;
  height: number;
}

interface PanelProps {
  /** Sits in the bar that drags the panel, and is all that is left of it while it is closed. */
  header: ReactNode;
  children: ReactNode;
  defaultPosition: { x: number; y: number };
  /** Hears where a drag has left the panel. */
  onMoved: (position: { x: number; y: number }) => void;
  isOpen: boolean;
  scale: number;
  /** How large it is while it is open, unless the window has less room. */
  size: Size;
  /** Hears what a drag of the corner asks for, and at its end that it is done. */
  onResize: (size: Size, isDone: boolean) => void;
}

/** The floating window. It owns its position. */
export function Panel(props: PanelProps) {
  const { header, children, defaultPosition, onMoved, isOpen, scale, size, onResize } = props;
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [position, setPosition] = useState(defaultPosition);
  const tooltips = useTooltips();

  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    // Where the panel shows, which the edge of the window may have moved.
    const { left, top } = element!.getBoundingClientRect();
    let next = position;
    trackDrag(e, {
      onMove: (x, y) => setPosition((next = { x: left + x, y: top + y })),
      onEnd: () => onMoved(next),
    });
  };

  const startResize = (e: PointerEvent<HTMLDivElement>) => {
    const { left, top, width, height } = element!.getBoundingClientRect();
    let next = size;
    trackDrag(e, {
      onMove: (x, y) => {
        // The other corner stays where it shows, so the panel ends where the window does.
        setPosition({ x: left, y: top });
        next = {
          width: Math.min(width + x, window.innerWidth - left) / scale,
          height: Math.min(height + y, window.innerHeight - top) / scale,
        };
        onResize(next, false);
      },
      onEnd: () => {
        onMoved({ x: left, y: top });
        onResize(next, true);
      },
    });
  };

  return (
    <PanelContext.Provider value={element}>
      <div
        className={cx(theme.theme, styles.root, !isOpen && styles.closed)}
        style={
          {
            '--x': `${position.x}px`,
            '--y': `${position.y}px`,
            '--scale': scale,
            '--own-width': `${size.width}px`,
            '--own-height': `${size.height}px`,
          } as CSSProperties
        }
        data-koota-devtools-root
        onKeyDown={keepTyping}
      >
        <div ref={setElement} className={styles.panel} {...tooltips}>
          <div className={styles.header} onPointerDown={startDrag}>
            {header}
          </div>
          {isOpen && <PaneContext.Provider value={element}>{children}</PaneContext.Provider>}
          {isOpen && (
            <div
              className={styles.corner}
              aria-label="Resize"
              onPointerDown={startResize}
              onDoubleClick={() => onResize({ width: 0, height: 0 }, true)}
            >
              <CornerIcon />
            </div>
          )}
        </div>
      </div>
    </PanelContext.Provider>
  );
}
