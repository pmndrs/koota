import type { ReactNode } from 'react';
import { useState } from 'react';
import { CutText } from './cut-text';
import { cx } from './cx';
import { Chevron } from './icons';
import styles from './page.module.css';
import { Row, RowIcon, RowKey, RowMeta, RowValue } from './row';

interface PartProps {
  children: ReactNode;
  title?: string;
}

/** The first line of a page: the glyph or badge of the rows that lead here, a title and actions. */
export function PageHeader({ children }: { children: ReactNode }) {
  return <div className={styles.header}>{children}</div>;
}

export function PageTitle(props: PartProps) {
  return <CutText {...props} className={styles.title} />;
}

/** What there is to do here, as icons at the right edge. */
export function PageActions({ children }: { children: ReactNode }) {
  return <span className={styles.actions}>{children}</span>;
}

/** What the page shows in short, as a row of `Fact`s under the header. */
export function PageFacts({ children }: { children: ReactNode }) {
  return <div className={styles.facts}>{children}</div>;
}

interface FactProps extends PartProps {
  label: string;
  /** Leaves the block out, for a picture. */
  plain?: boolean;
}

/** One block with a label above what it says. The title says more about it. */
export function Fact({ label, plain, title, children }: FactProps) {
  return (
    <div className={cx(styles.fact, plain && styles.plain)} title={title}>
      <div className={styles.factLabel}>{label}</div>
      <CutText className={styles.factValue}>{children}</CutText>
    </div>
  );
}

interface SectionProps {
  label: string;
  /** A quiet detail after the label, such as how many rows there are. */
  meta?: ReactNode;
  /** An `Info` that explains the section, at the right edge. */
  info?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** A part of a page, with a line between it and a header or section above. Whatever is inside is one tree of rows. */
export function Section(props: SectionProps) {
  const { label, meta, info, defaultOpen = true, children } = props;
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div className={styles.section}>
      <Row aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <RowIcon>
          <Chevron open={isOpen} />
        </RowIcon>
        <span className={styles.label}>{label}</span>
        {meta !== undefined && <RowMeta>{meta}</RowMeta>}
        {info && <span className={styles.actions}>{info}</span>}
      </Row>
      {isOpen && children}
    </div>
  );
}

/** One fact about what the page shows. */
export function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Row>
      <RowIcon />
      <RowKey>{label}</RowKey>
      <RowValue>{children}</RowValue>
    </Row>
  );
}
