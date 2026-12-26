import { type ReactNode, useContext, useEffect } from 'react';
import { CutText } from './cut-text';
import { cx } from './cx';
import { Chevron } from './icons';
import styles from './page.module.css';
import { PanelContext } from './panel';
import { Row, RowIcon, RowMeta } from './row';
import { ScrollArea, useScrollRef } from './scroll-area';
import { useKeptState } from './use-kept-state';

interface PartProps {
  children: ReactNode;
  title?: string;
}

/** The line of a page that stays below the tabs: a title or a search, and actions. */
export function PageHeader({ children }: { children: ReactNode }) {
  return <div className={styles.header}>{children}</div>;
}

/** Turns the header lighter over the first bit that the page moves under it. */
function HeaderShade() {
  const panel = useContext(PanelContext);
  const viewportRef = useScrollRef();

  useEffect(() => {
    if (!panel) return;
    const viewport = viewportRef.current!;
    const update = () => {
      panel.style.setProperty('--scrolled', String(Math.min(viewport.scrollTop / 14, 1)));
    };
    update();
    viewport.addEventListener('scroll', update, { passive: true });
    return () => {
      viewport.removeEventListener('scroll', update);
      panel.style.removeProperty('--scrolled');
    };
  }, [panel, viewportRef]);

  return null;
}

/** The rest of a page, which scrolls. */
export function PageBody({ children }: { children: ReactNode }) {
  return (
    <div className={styles.body}>
      <ScrollArea keptAs="scroll">
        <HeaderShade />
        <div className={styles.content}>{children}</div>
      </ScrollArea>
    </div>
  );
}

/** The rest of a page that does not scroll, such as a canvas, and is as tall as the panel can be. */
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
