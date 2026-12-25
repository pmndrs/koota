import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Button } from './button';
import { MoreIcon } from './icons';
import styles from './menu.module.css';

/** A button that opens a short list of rows. Picking one, or anything outside, closes it. */
export function Menu({ title, children }: { title: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: Event) => {
      if (!ref.current!.contains(e.target as Node)) setIsOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    // Captured, so an app that stops its own events still closes the menu.
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen]);

  return (
    <div ref={ref} className={styles.root}>
      <Button
        active={isOpen}
        tooltip={title}
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      >
        <MoreIcon />
      </Button>
      {isOpen && (
        <div className={styles.menu} onClick={() => setIsOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}
