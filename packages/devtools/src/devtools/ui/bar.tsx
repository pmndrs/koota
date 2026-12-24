import type { HTMLAttributes, ReactNode } from 'react';
import styles from './bar.module.css';

/** One whole split into parts that sit side by side, with what is free at the end. */
export function Bar({ free, children }: { free: number; children: ReactNode }) {
  return (
    <div className={styles.bar}>
      {children}
      {free > 0 && <span className={styles.free} style={{ flexGrow: free }} />}
    </div>
  );
}

interface BarPartProps extends HTMLAttributes<HTMLButtonElement> {
  /** The name of the part, which is not written on it. */
  label: string;
  /** How much of the whole it takes, in the unit of its siblings and the free part. */
  size: number;
}

export function BarPart({ label, size, ...props }: BarPartProps) {
  return <button {...props} aria-label={label} className={styles.part} style={{ flexGrow: size }} />;
}
