<script lang="ts">
  import type { Entity } from 'koota';
  import { useHas, useTrait, useWorld } from 'koota/svelte';
  import type { Attachment } from 'svelte/attachments';
  import { cardSize } from '../../cards/size';
  import { Card } from '../../cards/traits';
  import { Dragging } from '../../input/traits';
  import { spellAppearance } from '../spell-art/appearance';
  import { CardElement } from '../traits';
  import SpellArt from './spell-art.svelte';

  let { entity }: { entity: Entity } = $props();
  const world = useWorld();

  const card = useTrait(() => entity, Card);
  const isDragging = useHas(() => entity, Dragging);

  const attach: Attachment<HTMLElement> = (element) => {
    entity.add(CardElement(element));
    return () => {
      if (entity.isAlive()) entity.remove(CardElement);
    };
  };
</script>

{#if card.current}
  {@const { name, cost, description } = card.current}
  {@const appearance = spellAppearance(name)}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <article
    {@attach attach}
    tabindex="0"
    aria-label={name}
    data-surface={appearance.surface}
    class={['card', { dragging: isDragging.current }]}
    style:width="{cardSize.width}px"
    style:height="{cardSize.height}px"
    style:--base={appearance.base}
    style:--light={appearance.light}
    style:--ink={appearance.ink}
  >
    <div class="card-face">
      <SpellArt {entity} {appearance} />
      <div class="card-cost" aria-label="Cost {cost}">{cost}</div>
      <div class="card-copy">
        <div class="card-name">{name}</div>
        <div class="card-description">{description}</div>
      </div>
    </div>
  </article>
{/if}
