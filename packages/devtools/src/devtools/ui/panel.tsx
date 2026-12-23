import type { PointerEvent, ReactNode } from 'react';
import { createContext, useEffect, useRef, useState } from 'react';
import { Button } from './button';
import { cx } from './cx';
import styles from './panel.module.css';
import theme from './theme.module.css';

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

interface PanelProps {
  /** Sits in the bar that drags the panel and stays when it is collapsed. */
  header: ReactNode;
  children: ReactNode;
  defaultPosition: { x: number; y: number };
  defaultOpen: boolean;
}

/** The floating window. It owns its position, its zoom and whether it is collapsed. */
export function Panel({ header, children, defaultPosition, defaultOpen }: PanelProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [position, setPosition] = useState(defaultPosition);
  const grab = useRef({ x: 0, y: 0 });
  const zoom = useZoomShortcuts();

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // Buttons in the bar keep their click.
    if ((e.target as Element).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { x: e.clientX - position.x, y: e.clientY - position.y };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    setPosition({ x: e.clientX - grab.current.x, y: e.clientY - grab.current.y });
  };

  return (
    <PanelContext.Provider value={element}>
      <div
        className={cx(theme.theme, styles.root)}
        style={{ top: position.y, left: position.x, transform: `scale(${zoom})` }}
        data-koota-devtools-root
      >
        <div ref={setElement} className={styles.panel}>
          <div className={styles.header} onPointerDown={onPointerDown} onPointerMove={onPointerMove}>
            {header}
            <Button onClick={() => setIsOpen(!isOpen)} title={isOpen ? 'Collapse' : 'Expand'}>
              {isOpen ? '−' : '+'}
            </Button>
          </div>
          {isOpen && children}
        </div>
      </div>
    </PanelContext.Provider>
  );
}
