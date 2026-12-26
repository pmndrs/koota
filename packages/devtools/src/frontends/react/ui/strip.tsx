import { type CSSProperties, type ReactNode, type SyntheticEvent, useState } from 'react';
import { cx } from './cx';
import styles from './strip.module.css';
import { Tooltip } from './tooltip';

export interface StripPart {
  key: string | number;
  /** How long it took, next to the others. */
  time: number;
  /** Names it for a screen reader, when it can be clicked. */
  name?: string;
  label: ReactNode;
  onClick?: () => void;
}

interface StripProps {
  parts: StripPart[];
  /** Compares the parts by their height, as bars, and not by their width. */
  bars?: boolean;
}

/**
 * What took time, in order. The longer it took, the larger and the brighter it is, and each part
 * says what it is as soon as the mouse is on it.
 */
export function Strip({ parts, bars }: StripProps) {
  const [pointed, setPointed] = useState<{ anchor: HTMLElement; key: StripPart['key'] } | null>(null);
  const label = parts.find(({ key }) => key === pointed?.key)?.label;
  const longest = Math.max(...parts.map(({ time }) => time)) || 1;

  return (
    <div
      className={cx(styles.strip, bars && styles.bars)}
      style={{ '--parts': parts.length } as CSSProperties}
      onMouseLeave={() => setPointed(null)}
    >
      {parts.map(({ key, time, name, onClick }) => {
        const Part = onClick ? 'button' : 'span';
        const point = (e: SyntheticEvent<HTMLElement>) =>
          setPointed({ anchor: e.currentTarget, key });
        return (
          <Part
            key={key}
            aria-label={name}
            className={styles.part}
            style={{ '--share': time / longest, flexGrow: bars ? 1 : time } as CSSProperties}
            onClick={onClick}
            onMouseEnter={point}
            onFocus={onClick && point}
            onBlur={onClick && (() => setPointed(null))}
          >
            <span />
          </Part>
        );
      })}
      {pointed && label && (
        <Tooltip anchor={pointed.anchor} now>
          {label}
        </Tooltip>
      )}
    </div>
  );
}
