import { useActions, useWorld } from '@koota/react';
import type { ReactNode } from 'react';
import { navigationActions } from '../../navigation/actions';
import { getBackName } from '../../navigation/screen';
import { Button } from './ui/button';
import { CutText } from './ui/cut-text';
import { BackIcon } from './ui/icons';
import styles from './page-title.module.css';

interface PageTitleProps {
  children: ReactNode;
  title?: string;
}

/** What a page is about, after an arrow back when it was opened from somewhere else than its list. */
export function PageTitle(props: PageTitleProps) {
  const { goBack } = useActions(navigationActions);
  const backName = getBackName(useWorld());

  return (
    <>
      {backName !== null && (
        <span className={styles.back}>
          <Button icon tooltip={`Back to ${backName}`} onClick={goBack}>
            <BackIcon />
          </Button>
        </span>
      )}
      <CutText {...props} className={styles.title} />
    </>
  );
}
