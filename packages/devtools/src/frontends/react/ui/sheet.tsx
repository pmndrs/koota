import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './button';
import { cx } from './cx';
import { BackIcon } from './icons';
import { PaneContext } from './pane';
import { RowName } from './row';
import styles from './sheet.module.css';
import { Spacer, Toolbar } from './toolbar';
import { trackDrag } from './track-drag';

interface SheetProps {
  title?: string;
  /** Icons at the right edge of the title. */
  actions?: ReactNode;
  /** Returns to the step before this one. */
  onBack?: () => void;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Slides over the page to pick something, as tall as what is in it. It can be dragged, and a fling
 * or a drag past its middle closes it. Escape goes back a step or closes it. It plays its exit
 * before reporting the close so the parent can unmount it.
 */
export function Sheet({ title, actions, onBack, onClose, children }: SheetProps) {
  const pane = useContext(PaneContext);
  const ref = useRef<HTMLDivElement>(null);
  /** How far down it is dragged, as a part of its height. Null while it is not. */
  const [pull, setPull] = useState<number | null>(null);
  const [exit, setExit] = useState<CSSProperties | null>(null);
  const isClosing = exit !== null;

  const close = (duration = 400, easing?: string) => {
    setExit({ animationDuration: `${duration}ms`, animationTimingFunction: easing });
    setTimeout(onClose, duration);
  };

  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (isClosing || e.defaultPrevented) return;
    const sheet = e.currentTarget;
    // A drag selects what is typed, and a list that has scrolled is not at its top to be pulled.
    for (let part = e.target as Element; part !== sheet; part = part.parentElement!) {
      if (part.tagName === 'INPUT' || part.scrollTop > 0) return;
    }

    const { height } = sheet.getBoundingClientRect();
    let pull = 0;
    trackDrag(e, {
      onMove: (_, y) => {
        // Upwards it only gives a little.
        pull = (y > 0 ? y : -10 * (1 - Math.exp(y / 50))) / height;
        setPull(pull);
      },
      onEnd: (speed) => {
        // It goes on for a while, so a short fling gets as far as a long drag.
        if (pull + (speed * 300) / height < 0.5) return setPull(null);
        close(Math.max(150, Math.min(height / Math.max(speed, 0.1), 400)), 'linear');
      },
    });
  };

  // A search leaves fewer rows, and its field must not move away while it is typed in.
  useLayoutEffect(() => {
    const sheet = ref.current;
    if (sheet) {
      sheet.style.minHeight = `min(${sheet.offsetHeight}px, 100% - var(--header-height))`;
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isClosing) return;
      if (onBack) onBack();
      else close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

  if (!pane) return null;

  return createPortal(
    <div
      data-sheet
      className={cx(styles.backdrop, isClosing && styles.backdropExit, pull !== null && styles.held)}
      style={{ ...exit, '--shade': `${100 * (1 - Math.max(0, pull ?? 0))}%` } as CSSProperties}
      onClick={(e) => e.target === e.currentTarget && !isClosing && close()}
    >
      <div
        ref={ref}
        className={cx(styles.sheet, isClosing && styles.sheetExit)}
        style={{ ...exit, translate: pull === null ? undefined : `0 ${100 * pull}%` }}
        onPointerDown={startDrag}
      >
        <div className={styles.handle} />
        {title && (
          <Toolbar>
            {onBack && (
              <Button icon onClick={onBack} tooltip="Back">
                <BackIcon />
              </Button>
            )}
            <RowName>{title}</RowName>
            <Spacer />
            {actions}
          </Toolbar>
        )}
        {children}
      </div>
    </div>,
    pane
  );
}
