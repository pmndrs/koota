import { type ReactNode, useContext, useEffect } from 'react';
import { CutText } from './cut-text';
import { cx } from './cx';
import { Chevron } from './icons';
import styles from './page.module.css';
import { PaneContext } from './pane';
import { Row, RowIcon, RowMeta } from './row';
import { ScrollArea, useScrollRef } from './scroll-area';
import { useKeptState } from './use-kept-state';

interface PartProps {
  children: ReactNode;
  title?: string;
}

interface PageHeaderProps {
  /** Goes with a `PageBody` that is. */
  narrow?: boolean;
  children: ReactNode;
}

/** The line of a page that stays below the tabs: a title or a search, and actions. */
export function PageHeader({ narrow, children }: PageHeaderProps) {
  return <div className={cx(styles.header, narrow && styles.narrow)}>{children}</div>;
}

/** Says what to do where a page will be. */
export function PagePrompt({ children }: { children: ReactNode }) {
  return <div className={cx(styles.header, styles.prompt)}>{children}</div>;
}

/** Turns the header lighter over the first bit that the page moves under it. */
function HeaderShade() {
  const pane = useContext(PaneContext);
  const viewportRef = useScrollRef();

  useEffect(() => {
    if (!pane) return;
    const viewport = viewportRef.current!;
    const update = () => {
      pane.style.setProperty('--scrolled', String(Math.min(viewport.scrollTop / 14, 1)));
    };
    update();
    viewport.addEventListener('scroll', update, { passive: true });
    return () => {
      viewport.removeEventListener('scroll', update);
      pane.style.removeProperty('--scrolled');
    };
  }, [pane, viewportRef]);

  return null;
}

interface PageBodyProps {
  /** Tells it from the one beside it, when both are of one screen. */
  keptAs?: string;
  /** Keeps it in the middle, for a page that has all of the room but rows that are read across. */
  narrow?: boolean;
  children: ReactNode;
}

/** The rest of a page, which scrolls. */
export function PageBody({ keptAs = 'scroll', narrow, children }: PageBodyProps) {
  return (
    <div className={styles.body}>
      <ScrollArea keptAs={keptAs}>
        <HeaderShade />
        <div className={cx(styles.content, narrow && styles.narrow)}>{children}</div>
      </ScrollArea>
    </div>
  );
}

/** The rest of a page that does not scroll, such as a canvas. */
export function PageView({ children }: { children: ReactNode }) {
  return <div className={styles.view}>{children}</div>;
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

/** The heading of a group of rows. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return <span className={styles.label}>{children}</span>;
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

/** A part of a page, with a line between it and a section above. Whatever is inside is one tree of rows. */
export function Section(props: SectionProps) {
  const { label, meta, info, defaultOpen = true, children } = props;
  const [isOpen, setIsOpen] = useKeptState(`section:${label}`, defaultOpen);

  return (
    <div className={styles.section}>
      <Row aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <RowIcon>
          <Chevron open={isOpen} />
        </RowIcon>
        <SectionLabel>{label}</SectionLabel>
        {meta !== undefined && <RowMeta>{meta}</RowMeta>}
        {info && <span className={styles.actions}>{info}</span>}
      </Row>
      {isOpen && children}
    </div>
  );
}
