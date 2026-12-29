import { CutText } from './cut-text';
import { cx } from './cx';
import { h, listen } from './element';
import { Chevron } from './icons';
import { createKeptState } from './kept-state';
import styles from './page.module.css';
import { PaneContext } from './pane';
import { onShown } from './refresh';
import { Row, RowIcon, RowMeta } from './row';
import { ScrollArea, Viewport } from './scroll-area';
import { type Child, createContext, type Live, onLeave, when } from './view';

/** An action the pane adds after the page's own actions. */
export const PageHeaderEnd = createContext<(() => Child) | null>(null);

interface PageHeaderProps {
  /** Goes with a `PageBody` that is. */
  narrow?: boolean;
}

/** The line of a page that stays below the tabs: a title or a search, and actions. */
export function PageHeader({ narrow }: PageHeaderProps, ...children: Child[]): HTMLElement {
  return h(
    'div',
    { class: cx(styles.header, narrow && styles.narrow) },
    ...children,
    PageHeaderEnd.get()?.()
  );
}

/** Says what to do where a page will be. */
export function PagePrompt(prompt: Child): HTMLElement {
  return h('div', { class: cx(styles.header, styles.prompt) }, prompt);
}

/** Turns the header lighter over the first bit that the page moves under it. */
function shadeHeader() {
  const pane = PaneContext.get();
  const viewport = Viewport.get()!;
  if (!pane) return;
  const update = () =>
    pane.style.setProperty('--scrolled', String(Math.min(viewport.scrollTop / 14, 1)));

  onShown(update);
  listen(viewport, 'scroll', update, { passive: true });
  onLeave(() => pane.style.removeProperty('--scrolled'));
}

interface PageBodyProps {
  /** Tells it from the one beside it, when both are of one screen. */
  keptAs?: string;
  /** Keeps it in the middle, for a page that has all of the room but rows that are read across. */
  narrow?: boolean;
}

/** The rest of a page, which scrolls. */
export function PageBody(props: PageBodyProps, build: () => Child): HTMLElement {
  const { keptAs = 'scroll', narrow } = props;
  return h(
    'div',
    { class: styles.body },
    ScrollArea({ keptAs }, () => {
      shadeHeader();
      return h('div', { class: cx(styles.content, narrow && styles.narrow) }, build());
    })
  );
}

/** The rest of a page that does not scroll, such as a canvas. */
export function PageView(...children: Child[]): HTMLElement {
  return h('div', { class: styles.view }, ...children);
}

/** What there is to do here, as icons at the right edge. */
export function PageActions(...actions: Child[]): HTMLElement {
  return h('span', { class: styles.actions }, ...actions);
}

/** What the page shows in short, as a row of `Fact`s under the header. */
export function PageFacts(...facts: Child[]): HTMLElement {
  return h('div', { class: styles.facts }, ...facts);
}

interface FactProps {
  /** Leaves the block out, for a picture. */
  plain?: boolean;
  title?: Live<string | undefined>;
}

/** One block with a label above what it says. The title says more about it. */
export function Fact(label: string, fact: Child, { plain, title }: FactProps = {}): HTMLElement {
  return h(
    'div',
    { class: cx(styles.fact, plain && styles.plain), title },
    h('div', { class: styles.factLabel }, label),
    CutText(fact, { class: styles.factValue })
  );
}

/** The heading of a group of rows. */
export function SectionLabel(label: Child): HTMLElement {
  return h('span', { class: styles.label }, label);
}

interface SectionProps {
  label: string;
  /** A quiet detail after the label, such as how many rows there are. */
  meta?: Child;
  /** An `Info` that explains the section, at the right edge. */
  info?: Child;
  defaultOpen?: boolean;
}

/** A part of a page, with a line between it and a section above. Whatever is inside is one tree of rows. */
export function Section(props: SectionProps, build: () => Child): HTMLElement {
  const { label, meta, info, defaultOpen = true } = props;
  const isOpen = createKeptState(`section:${label}`, defaultOpen);

  return h(
    'div',
    { class: styles.section },
    Row(
      { 'aria-expanded': isOpen, onclick: () => isOpen.set(!isOpen()) },
      RowIcon(Chevron({ open: isOpen })),
      SectionLabel(label),
      meta !== undefined && RowMeta(meta),
      info && h('span', { class: styles.actions }, info)
    ),
    when(isOpen, build)
  );
}
