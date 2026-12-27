import { Button } from './button';
import { h } from './element';
import { InfoIcon } from './icons';
import styles from './info.module.css';
import { createState } from './refresh';
import { Tooltip } from './tooltip';
import { type Child, when } from './view';

/** A sign beside a heading that explains it for as long as the mouse is on it. */
export function Info(label: string, build: () => Child): Child {
  const anchor = createState<HTMLElement | null>(null);
  const show = (e: { currentTarget: HTMLElement }) => anchor.set(e.currentTarget);
  const hide = () => anchor.set(null);

  return [
    Button(
      {
        icon: true,
        'aria-label': label,
        onmouseenter: show,
        onmouseleave: hide,
        onfocus: show,
        onblur: hide,
        // The heading it is in opens and closes with a click.
        onclick: (e) => e.stopPropagation(),
      },
      InfoIcon({ size: 9 })
    ),
    when(anchor, (anchor) => Tooltip({ anchor, text: true }, build())),
  ];
}

/** What there is to know, before the terms. */
export function InfoText(...text: Child[]): HTMLElement {
  return h('div', { class: styles.text }, ...text);
}

/** What a word means that the explained part uses. */
export function InfoTerm(term: string, ...meaning: Child[]): HTMLElement {
  return h(
    'div',
    { class: styles.term },
    h('span', { class: styles.name }, term),
    h('span', {}, ...meaning)
  );
}

/** A quiet last line. */
export function InfoNote(...note: Child[]): HTMLElement {
  return h('div', { class: styles.note }, ...note);
}
