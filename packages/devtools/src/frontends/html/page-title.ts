import { followBack } from './navigation';
import styles from './page-title.module.css';
import { Button } from './ui/button';
import { CutText } from './ui/cut-text';
import { h } from './ui/element';
import { BackIcon } from './ui/icons';
import { type Child, type Live, when } from './ui/view';

/** What a page is about, after an arrow back to the screen it was opened from. */
export function PageTitle(text: Child, title?: Live<string | undefined>): Child {
  const { name, goBack } = followBack();

  return [
    when(
      () => name() !== null,
      () =>
        h(
          'span',
          { class: styles.back },
          Button({ icon: true, tooltip: () => `Back to ${name()}`, onclick: goBack }, BackIcon())
        )
    ),
    CutText(text, { class: styles.title, title }),
  ];
}
