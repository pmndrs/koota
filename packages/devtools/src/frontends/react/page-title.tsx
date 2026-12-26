import type { ReactNode } from 'react';
import { Button } from './ui/button';
import { CutText } from './ui/cut-text';
import { BackIcon } from './ui/icons';
import { useBack } from './use-navigation';
import styles from './page-title.module.css';

interface PageTitleProps {
  children: ReactNode;
  title?: string;
}

/** What a page is about, after an arrow back to the screen it was opened from. */
export function PageTitle(props: PageTitleProps) {
  const { name, goBack } = useBack();

  return (
    <>
      {name !== null && (
        <span className={styles.back}>
          <Button icon tooltip={`Back to ${name}`} onClick={goBack}>
            <BackIcon />
          </Button>
        </span>
      )}
      <CutText {...props} className={styles.title} />
    </>
  );
}
