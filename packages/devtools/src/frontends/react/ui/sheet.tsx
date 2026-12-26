import type { ReactNode } from 'react';
import { useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './button';
import { cx } from './cx';
import { BackIcon } from './icons';
import { PanelContext } from './panel';
import { RowName } from './row';
import styles from './sheet.module.css';
import { Toolbar } from './toolbar';

interface SheetProps {
  title?: string;
  /** Returns to the step before this one. */
  onBack?: () => void;
  onClose: () => void;
  /** Only as tall as what is in it, so the page stays in view while it changes. */
  low?: boolean;
  children: ReactNode;
}

/**
 * Slides over the panel to pick something. Escape goes back a step or closes it, and it plays its
 * exit before reporting the close so the parent can unmount it.
 */
export function Sheet({ title, onBack, onClose, low, children }: SheetProps) {
  const panel = useContext(PanelContext);
  const [isClosing, setIsClosing] = useState(false);

  const close = () => {
    setIsClosing(true);
    setTimeout(onClose, 400);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isClosing) return;
      if (onBack) onBack();
      else close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

  if (!panel) return null;

  return createPortal(
    <div
      data-sheet
      className={cx(styles.backdrop, isClosing && styles.backdropExit)}
      onClick={(e) => e.target === e.currentTarget && !isClosing && close()}
    >
      <div className={cx(styles.sheet, low && styles.low, isClosing && styles.sheetExit)}>
        {title && (
          <Toolbar>
            {onBack && (
              <Button icon onClick={onBack} tooltip="Back">
                <BackIcon />
              </Button>
            )}
            <RowName>{title}</RowName>
          </Toolbar>
        )}
        {children}
      </div>
    </div>,
    panel
  );
}
