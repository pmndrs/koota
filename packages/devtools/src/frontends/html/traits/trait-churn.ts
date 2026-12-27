import type { ChurnSign } from '@koota/core/src/trait/churn';
import type { Churn } from '../../../traits/churn';
import { Level } from '../ui/bar';
import { formatCount } from '../ui/format-count';
import { Info, InfoNote, InfoTerm, InfoText } from '../ui/info';
import { Row, RowCount, RowIcon, RowKey, RowName, RowStack } from '../ui/row';
import { type Child, when } from '../ui/view';

/** Says what churn is and what comes of it. */
export function ChurnInfo(): Child {
  return Info('About churn', () => [
    InfoText(
      'A trait churns when it keeps moving its entities between tables. Once it churns too much, ',
      'Koota makes it sparse, so adding and removing it gets cheap. It does so while your app runs.'
    ),
    InfoTerm('removals', 'How often entities lost it lately. This fades when it stops.'),
    InfoTerm('small tables', 'How many small tables a tag splits entities into.'),
    InfoNote('The first of them to fill up makes it sparse.'),
  ]);
}

function Sign(label: string, title: string, sign: () => ChurnSign): HTMLElement {
  return Row(
    { tall: true, title },
    RowIcon(),
    RowStack(
      { bar: Level(() => sign().count / sign().limit) },
      RowName(RowKey(label)),
      RowCount(() => `${formatCount(sign().count)} of ${formatCount(sign().limit)}`)
    )
  );
}

/** Each sign that a trait churns, and how close it is to moving the trait. */
export function ChurnSigns(churn: () => Churn): Child {
  return [
    Sign(
      'removals',
      'The limit is twice the entities that have the trait, and at least 64',
      () => churn().removals
    ),
    when(
      () => churn().smallTables !== undefined,
      () =>
        Sign(
          'small tables',
          'Koota looks at these when the tables or entities of the world double',
          () => churn().smallTables!
        )
    ),
    when(
      () => churn().isKept,
      () =>
        Row(
          { title: 'It uses tables() on the trait' },
          RowIcon(),
          RowKey('kept in tables by a query')
        )
    ),
  ];
}
