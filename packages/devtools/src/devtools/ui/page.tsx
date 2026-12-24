import type { ReactNode } from 'react';
import { useState } from 'react';
import { Chevron } from './icons';
import styles from './page.module.css';
import { Row, RowKey, RowMeta, RowValue } from './row';
import { Spacer } from './toolbar';

interface PageProps {
  /** The glyph or badge of the rows that lead here. */
  icon: ReactNode;
  title: string;
  /** The title in full, when it is cut short or stands for more. */
  tooltip?: string;
  /** A quiet detail after the title. */
  detail?: ReactNode;
  /** What there is to do here, on the right of the title. */
  action?: ReactNode;
  children: ReactNode;
}

/** A detail view with a heading followed by sections. */
export function Page({ icon, title, tooltip, detail, action, children }: PageProps) {
  return (
    <>
      <div className={styles.header}>
        {icon}
        <span className={styles.title} title={tooltip}>
          {title}
        </span>
        {detail}
        <Spacer />
        {action}
      </div>
      {children}
    </>
  );
}

interface SectionProps {
  /** Left out where the title of the page says enough. */
  label?: string;
  count?: number;
  /** What sits at the right edge of the label while the section is open. */
  end?: ReactNode;
  /** When set the section starts collapsed and shows this in place of its rows. */
  summary?: string;
  children: ReactNode;
}

export function Section({ label, count, end, summary, children }: SectionProps) {
  const isCollapsible = summary !== undefined;
  const [isOpen, setIsOpen] = useState(!isCollapsible);

  return (
    <div className={styles.section}>
      {label && (
        <Row flat onClick={isCollapsible ? () => setIsOpen(!isOpen) : undefined}>
          <span className={styles.label}>{label}</span>
          {isCollapsible && <Chevron open={isOpen} />}
          {count !== undefined && <RowMeta>{count}</RowMeta>}
          {!isOpen && summary && <RowMeta>{summary}</RowMeta>}
          {isOpen && end}
        </Row>
      )}
      {isOpen && children}
    </div>
  );
}

/** One fact about what the page shows. */
export function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Row>
      <RowKey>{label}</RowKey>
      <RowValue>{children}</RowValue>
    </Row>
  );
}
