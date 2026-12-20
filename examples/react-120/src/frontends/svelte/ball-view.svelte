<script lang="ts">
  import type { Entity } from 'koota';
  import { useActions, useTrait, useWorld } from 'koota/svelte';
  import type { Attachment } from 'svelte/attachments';
  import { ballActions } from '../../balls/actions';
  import { Ball, Position } from '../../balls/traits';
  import { inputActions } from '../../input/actions';
  import { BallElement } from '../traits';

  let { entity }: { entity: Entity } = $props();
  const world = useWorld();

  const { hover } = useActions(ballActions);
  const { grab, move, release } = useActions(inputActions);
  const ball = useTrait(() => entity, Ball);
  // Only the pointer that grabbed the ball can move or release it.
  let grabbedBy: number | null = null;

  const attach: Attachment<HTMLDivElement> = (element) => {
    entity.add(BallElement(element));
    return () => {
      if (entity.isAlive()) entity.remove(BallElement);
    };
  };

  function handleGrab(event: PointerEvent & { currentTarget: HTMLDivElement }) {
    if (!grab(entity, { x: event.clientX, y: event.clientY }, entity.get(Position)!)) return;
    grabbedBy = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function handleMove(event: PointerEvent) {
    if (event.pointerId === grabbedBy) move(entity, { x: event.clientX, y: event.clientY });
  }
  function handleRelease(event: PointerEvent) {
    if (event.pointerId !== grabbedBy) return;
    grabbedBy = null;
    release(entity);
  }
</script>

{#if ball.current}
  {@const { radius, color } = ball.current}
  <div
    {@attach attach}
    class="ball"
    role="presentation"
    style:width="{radius * 2}px"
    style:height="{radius * 2}px"
    style:background-color="rgb({color.r}, {color.g}, {color.b})"
    onpointerenter={() => hover(entity)}
    onpointerdown={handleGrab}
    onpointermove={handleMove}
    onpointerup={handleRelease}
    onpointercancel={handleRelease}
    onlostpointercapture={handleRelease}
  ></div>
{/if}
