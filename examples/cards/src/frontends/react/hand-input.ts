import type { Entity, World } from 'koota';
import { dragActions } from '../../input/actions';
import { CardElement } from './traits';

export function attachHandInput(world: World, table: HTMLElement) {
  const drag = dragActions(world);
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let inspected: HTMLElement | null = null;
  let press: {
    card: Entity;
    element: HTMLElement;
    id: number;
    origin: { x: number; y: number };
    center: { x: number; y: number };
    dragging: boolean;
  } | null = null;

  function cardAt(event: Event) {
    return event.target instanceof Element ? event.target.closest<HTMLElement>('.card') : null;
  }

  function inspect(element: HTMLElement | null) {
    if (element === inspected) return;
    inspected?.removeAttribute('data-inspected');
    inspected = element;
    inspected?.setAttribute('data-inspected', '');
  }

  function lift() {
    if (!press) return;
    if (!drag.start(press.card, press.origin, press.center)) {
      press = null;
      return;
    }
    press.dragging = true;
    inspect(null);
  }

  function down(event: PointerEvent) {
    if (press || !event.isPrimary || event.button !== 0) return;
    const element = cardAt(event);
    if (!element) return inspect(null);
    const card = Array.from(world.query(CardElement)).find(
      (entity) => entity.get(CardElement) === element
    );
    if (card === undefined) return;
    const face = element.querySelector('.card-face')!.getBoundingClientRect();
    press = {
      card,
      element,
      id: event.pointerId,
      dragging: false,
      origin: { x: event.clientX, y: event.clientY },
      center: { x: face.left + face.width / 2, y: face.top + face.height / 2 },
    };
    // The table keeps capture while React moves a card to its new place in the hand.
    table.setPointerCapture(event.pointerId);
    if (event.pointerType !== 'touch') lift();
  }

  function move(event: PointerEvent) {
    if (!press) {
      if (event.pointerType !== 'touch' && !event.buttons) inspect(cardAt(event));
      return;
    }
    if (event.pointerId !== press.id) return;
    if (!press.dragging) {
      if (Math.hypot(event.clientX - press.origin.x, event.clientY - press.origin.y) < 7) return;
      lift();
      if (!press) return;
    }
    drag.move(press.card, { x: event.clientX, y: event.clientY });
  }

  function release(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    if (press.dragging) {
      if (event.type === 'pointerup') {
        drag.end(press.card, { x: event.clientX, y: event.clientY });
      } else drag.cancel(press.card);
    } else if (event.type === 'pointerup') {
      inspect(inspected === press.element ? null : press.element);
    }
    press = null;
  }

  table.addEventListener('pointerdown', down, options);
  table.addEventListener('pointermove', move, options);
  table.addEventListener('pointerup', release, options);
  table.addEventListener('pointercancel', release, options);
  table.addEventListener('lostpointercapture', release, options);
  table.addEventListener(
    'pointerleave',
    (event) => {
      if (!press && event.pointerType !== 'touch') inspect(null);
    },
    options
  );
  table.addEventListener(
    'focusin',
    (event) => {
      const card = cardAt(event);
      if (!press && card?.matches(':focus-visible')) inspect(card);
    },
    options
  );
  table.addEventListener('focusout', () => inspect(null), options);
  return () => {
    controller.abort();
    if (press?.dragging) drag.cancel(press.card);
    inspect(null);
  };
}
