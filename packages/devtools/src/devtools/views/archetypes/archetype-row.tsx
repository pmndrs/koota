import { type Archetype, getArchetypeName } from '../../model/archetypes';
import { useSend } from '../../state/use-nav';
import { useWorld } from '../../state/use-world';
import { ArchetypeIcon } from '../../ui/icons';
import { Row, RowCount, RowIcon, RowMeta, RowName } from '../../ui/row';

export function ArchetypeRow({ archetype }: { archetype: Archetype }) {
  const send = useSend();
  const { label, others, title } = getArchetypeName(useWorld(), archetype);

  return (
    <Row title={title} onClick={() => send({ type: 'open-archetype', archetype })}>
      <RowIcon>
        <ArchetypeIcon />
      </RowIcon>
      <RowName>{label}</RowName>
      {others > 0 && <RowMeta>+{others}</RowMeta>}
      <RowCount>{archetype.entities.length}</RowCount>
    </Row>
  );
}
