import styles from './cut-text.module.css';
import { h } from './element';
import { type Child, type Live, map } from './view';

interface CutTextProps {
  class?: Live<string>;
  title?: Live<string | undefined>;
}

/** One line of text that ends where its room does. All of it shows while the mouse rests on it. */
export function CutText(text: Child, { class: name = '', title }: CutTextProps = {}): HTMLElement {
  const names = map(name, (name) => `${styles.cut} ${name}`);
  return h('span', { class: names, title, 'data-cut': '' }, text);
}
