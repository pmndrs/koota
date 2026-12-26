import type { Hooked } from '../../../hooks/hooks';
import { EntityGlyph } from '../entities/entity-glyph';
import { countHooks, HookInfo } from '../hooks/hook-section';
import { QueryRow } from '../queries/query-row';
import { TraitRow } from '../traits/trait-row';
import { Section } from '../ui/page';
import { Empty, Row, RowIcon, RowMeta, RowName } from '../ui/row';
import { useWorldHooks } from '../use-app-data';
import { useAppWorld } from '../use-app-world';

function HookedRow({ trait, query, hooks }: Hooked) {
  const names = [...new Set(hooks.map(({ name }) => name))];
  const detail = <RowMeta yields>{names.join(' ')}</RowMeta>;

  if (trait) return <TraitRow trait={trait}>{detail}</TraitRow>;
  if (query) {
    return (
      <QueryRow query={query} amongTraits>
        {detail}
      </QueryRow>
    );
  }
  return (
    <Row>
      <RowIcon wide>
        <EntityGlyph isWorld />
      </RowIcon>
      <RowName>World</RowName>
      {detail}
    </Row>
  );
}

/** Whatever has hooks. It is always there, since they come and go with the views of an app. */
export function WorldHooks() {
  const hooked = useWorldHooks(useAppWorld());

  return (
    <Section
      label="Hooks"
      meta={countHooks(hooked.flatMap(({ hooks }) => hooks))}
      info={<HookInfo />}
      defaultOpen={false}
    >
      {hooked.length === 0 && <Empty>No hooks</Empty>}
      {hooked.map((hooked) => (
        <HookedRow key={hooked.trait?.id ?? hooked.query?.hash ?? 'world'} {...hooked} />
      ))}
    </Section>
  );
}
