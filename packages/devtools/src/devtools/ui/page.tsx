import type { ReactNode } from 'react';
import { useState } from 'react';
import { Chevron } from './icons';
import styles from './page.module.css';
import { Row, RowKey, RowMeta, RowValue } from './row';

interface PageProps {
  /** The glyph or badge of the rows that lead here. */
  icon: ReactNode;
  title: string;
  /** The one thing to do here, on the right of the title. */
  action?: ReactNode;
  children: ReactNode;
}

/** A detail view with a heading followed by sections. */
export function Page({ icon, title, action, children }: PageProps) {
  return (
    <>
      <div className={styles.header}>
        {icon}
        <span className={styles.title}>{title}</span>
        {action}
      </div>
      {children}
    </>
  );
}

interface SectionProps {
  label: string;
  count?: number;
  /** When set the section starts collapsed and shows this in place of its rows. */
  summary?: string;
  children: ReactNode;
}

export function Section({ label, count, summary, children }: SectionProps) {
  const isCollapsible = summary !== undefined;
  const [isOpen, setIsOpen] = useState(!isCollapsible);

  return (
    <div className={styles.section}>
      <Row flat onClick={isCollapsible ? () => setIsOpen(!isOpen) : undefined}>
        <span className={styles.label}>{label}</span>
        {isCollapsible && <Chevron open={isOpen} />}
        {count !== undefined && <RowMeta>{count}</RowMeta>}
        {!isOpen && <RowMeta>{summary}</RowMeta>}
      </Row>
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
