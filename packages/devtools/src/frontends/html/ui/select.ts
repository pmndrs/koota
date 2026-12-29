import { h } from './element';
import { Chevron } from './icons';
import styles from './select.module.css';
import { bind, type Child, each } from './view';

interface SelectProps {
  options: () => { value: string; name: string }[];
  picked: () => string;
  onPick: (value: string) => void;
}

/** A native select that looks like a button, for picking one of many by name. */
export function Select({ options, picked, onPick }: SelectProps): Child {
  const select = h(
    'select',
    { class: styles.select, onchange: () => onPick(select.value) },
    each(
      options,
      ({ value }) => value,
      ({ value }, option) => h('option', { value }, () => option().name)
    )
  );
  // After its options, which have to be there to be picked.
  bind(picked, (value) => (select.value = value));
  return h(
    'span',
    { class: styles.root },
    select,
    h('span', { class: styles.arrow }, Chevron({ open: true }))
  );
}
