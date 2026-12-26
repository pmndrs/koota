import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent,
  ReactNode,
} from 'react';
import { createContext, useState } from 'react';
import { cx } from './cx';
import styles from './panel.module.css';
import theme from './theme.module.css';
import { trackDrag } from './track-drag';
import { useTooltips } from './use-tooltips';

/** The element of the panel, for overlays that cover it. */
export const PanelContext = createContext<HTMLDivElement | null>(null);

/** Keeps what is typed in the panel from the app, which may steer by the same keys. */
function keepTyping(e: ReactKeyboardEvent) {
  if (!(e.target instanceof HTMLInputElement)) return;
  if (e.key !== 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey) e.stopPropagation();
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
}

/** The floating window. It owns its position. */
export function Panel(props: PanelProps) {
  const { header, children, defaultPosition, onMoved, isOpen, scale } = props;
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

  return (
    <PanelContext.Provider value={element}>
      <div
        className={cx(theme.theme, styles.root, !isOpen && styles.closed)}
        style={
          {
            '--x': `${position.x}px`,
            '--y': `${position.y}px`,
            '--scale': scale,
          } as CSSProperties
        }
        data-koota-devtools-root
        onKeyDown={keepTyping}
      >
        <div ref={setElement} className={styles.panel} {...tooltips}>
          <div className={styles.header} onPointerDown={startDrag}>
            {header}
          </div>
          {isOpen && children}
        </div>
      </div>
    </PanelContext.Provider>
  );
}
