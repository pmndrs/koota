import type { ReactNode, SyntheticEvent } from 'react';
import { useState } from 'react';
import { Button } from './button';
import { InfoIcon } from './icons';
import styles from './info.module.css';
import { Tooltip } from './tooltip';

interface InfoProps {
  /** Names the button. */
  label: string;
  children: ReactNode;
}

/** A sign beside a heading that explains it for as long as the mouse is on it. */
export function Info({ label, children }: InfoProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const show = (e: SyntheticEvent<HTMLElement>) => setAnchor(e.currentTarget);
  const hide = () => setAnchor(null);

  return (
    <>
      <Button
        icon
        aria-label={label}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        // The heading it is in opens and closes with a click.
        onClick={(e) => e.stopPropagation()}
      >
        <InfoIcon size={9} />
      </Button>
      {anchor && (
        <Tooltip anchor={anchor} now text>
          {children}
        </Tooltip>
      )}
    </>
  );
}

/** What there is to know, before the terms. */
export function InfoText({ children }: { children: ReactNode }) {
  return <div className={styles.text}>{children}</div>;
}

/** What a word means that the explained part uses. */
export function InfoTerm({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className={styles.term}>
      <span className={styles.name}>{term}</span>
      <span>{children}</span>
    </div>
  );
}

/** A quiet last line. */
export function InfoNote({ children }: { children: ReactNode }) {
  return <div className={styles.note}>{children}</div>;
}
