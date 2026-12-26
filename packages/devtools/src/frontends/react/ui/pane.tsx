import { createContext, type ReactNode, useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';
import styles from './pane.module.css';

/** The element that a page is on, for the sheets over it. */
export const PaneContext = createContext<HTMLElement | null>(null);

/** The panes of the panel. Null while there is room for one page only. */
const SplitContext = createContext<HTMLElement | null>(null);

/** Whether another pane fits beside the page. */
export function useIsSplit(): boolean {
  return useContext(SplitContext) !== null;
}

function Pane({ side, children }: { side?: 'half' | 'part'; children: ReactNode }) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setElement} className={cx(styles.pane, side && styles[side])}>
      <PaneContext.Provider value={element}>{children}</PaneContext.Provider>
    </div>
  );
}

interface SplitProps {
  children: ReactNode;
  /** What is beside it. Without any the page has all of the room. */
  aside: ReactNode;
  /** Leaves more of the room to the page, for a drawing. */
  isDrawing: boolean;
}

/** A page with another beside it, each with a line of its own in the header. */
export function Split({ children, aside, isDrawing }: SplitProps) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  return (
    <SplitContext.Provider value={element}>
      <div ref={setElement} className={styles.split}>
        <Pane>{children}</Pane>
        {aside && <Pane side={isDrawing ? 'part' : 'half'}>{aside}</Pane>}
      </div>
    </SplitContext.Provider>
  );
}

/** What a drawing tells of a part that was picked in it, beside the drawing. */
export function Aside({ children }: { children: ReactNode }) {
  const split = useContext(SplitContext);
  return split && createPortal(<Pane side="part">{children}</Pane>, split);
}
