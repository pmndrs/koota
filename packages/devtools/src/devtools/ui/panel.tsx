import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent,
  ReactNode,
} from 'react';
import { createContext, useEffect, useState } from 'react';
import { cx } from './cx';
import styles from './panel.module.css';
import theme from './theme.module.css';
import { useTooltips } from './use-tooltips';

/** The element of the panel, for overlays that cover it. */
export const PanelContext = createContext<HTMLDivElement | null>(null);

/**
 * Cmd or Ctrl with plus, minus and zero scale the whole panel, which keeps it
 * readable on dense displays without touching the host page's zoom.
 */
function useZoomShortcuts() {
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key === '+' || e.key === '=') setZoom((prev) => Math.min(prev + 0.1, 2));
      else if (e.key === '-') setZoom((prev) => Math.max(prev - 0.1, 0.5));
      else if (e.key === '0') setZoom(1);
      else return;
      e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return zoom;
}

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
  isOpen: boolean;
}

/** The floating window. It owns its position and its zoom. */
export function Panel({ header, children, defaultPosition, isOpen }: PanelProps) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [position, setPosition] = useState(defaultPosition);
  const zoom = useZoomShortcuts();
  const tooltips = useTooltips();

  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    const bar = e.currentTarget;
    const { pointerId, clientX, clientY } = e;
    // Where the panel shows, which the edge of the window may have moved.
    const { left, top } = element!.getBoundingClientRect();

    const onMove = (move: globalThis.PointerEvent) => {
      const x = move.clientX - clientX;
      const y = move.clientY - clientY;
      // A press on a button is a click until it has moved. The capture then takes the click from it.
      if (!bar.hasPointerCapture(pointerId)) {
        if (Math.hypot(x, y) < 4) return;
        bar.setPointerCapture(pointerId);
      }
      setPosition({ x: left + x, y: top + y });
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };

    // The pointer can leave a small bar before it has moved far enough to be captured.
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  return (
    <PanelContext.Provider value={element}>
      <div
        className={cx(theme.theme, styles.root, !isOpen && styles.closed)}
        style={
          {
            '--x': `${position.x}px`,
            '--y': `${position.y}px`,
            transform: `scale(${zoom})`,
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
