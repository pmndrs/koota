import type { World } from '@koota/core';
import type { ReactNode } from 'react';
import { getWorldEntity, getWorldName } from '../../model/entity-info';
import type { Tab } from '../../state/nav';
import { useSend } from '../../state/use-nav';
import { useWorldOverview } from '../../state/use-world-data';
import { WorldProvider } from '../../state/use-world';
import { ArchetypeIcon, EntityIcon, GraphIcon, QueryIcon, TraitIcon } from '../../ui/icons';
import { Page, Section } from '../../ui/page';
import { Empty, Row, RowCount, RowIcon, RowMeta, RowName } from '../../ui/row';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityTraits } from '../entities/entity-traits';
import { AddTrait } from '../entities/trait-picker';

/** The overview of one world: how much it has of everything, and the traits it holds itself. */
export function WorldDetail({ world }: { world: World }) {
  const overview = useWorldOverview(world);
  const worldEntity = getWorldEntity(world);

  return (
    <WorldProvider value={world}>
      <Page
        icon={<EntityGlyph isWorld />}
        title={getWorldName(world)}
        action={worldEntity !== null && <AddTrait entity={worldEntity} />}
      >
        <Section>
          <TabRow tab="entities" icon={<EntityIcon />} label="Entities" count={overview.entities} />
          <TabRow
            tab="archetypes"
            icon={<ArchetypeIcon />}
            label="Archetypes"
            detail={overview.emptyArchetypes > 0 && `${overview.emptyArchetypes} empty`}
            count={overview.archetypes}
          />
          <TabRow
            tab="traits"
            icon={<TraitIcon />}
            label="Traits"
            detail={overview.sparseTraits > 0 && `${overview.sparseTraits} sparse`}
            count={overview.traits}
          />
          <TabRow
            tab="queries"
            icon={<QueryIcon />}
            label="Queries"
            detail={overview.emptyQueries > 0 && `${overview.emptyQueries} empty`}
            count={overview.queries}
          />
          <TabRow tab="graph" icon={<GraphIcon />} label="Relations" count={overview.relations} />
        </Section>

        {worldEntity === null ? (
          <Empty>This world was destroyed</Empty>
        ) : (
          <EntityTraits entity={worldEntity} label="World traits" />
        )}
      </Page>
    </WorldProvider>
  );
}

interface TabRowProps {
  tab: Tab;
  icon: ReactNode;
  label: string;
  detail?: string | false;
  count: number;
}

function TabRow({ tab, icon, label, detail, count }: TabRowProps) {
  const send = useSend();

  return (
    <Row onClick={() => send({ type: 'show-tab', tab })}>
      <RowIcon>{icon}</RowIcon>
      <RowName>{label}</RowName>
      {detail && <RowMeta>{detail}</RowMeta>}
      <RowCount>{count}</RowCount>
    </Row>
  );
}
