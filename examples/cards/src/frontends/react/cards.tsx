import type { Entity } from 'koota';
import { useHas, useQueryFirst, useTrait, useWorld } from 'koota/react';
import { useCallback, useEffect, useRef, type CSSProperties } from 'react';
import Stats from 'stats.js';
import { cardSize } from '../../cards/size';
import { Card } from '../../cards/traits';
import { Hand, OrderedCards } from '../../hands/traits';
import { Dragging, ReducedMotion, Viewport } from '../../input/traits';
import { attachHandInput } from './hand-input';
import { schedule } from './schedule';
import { spellAppearance } from './spell-art/appearance';
import { SpellArt } from './spell-art/spell-art';
import { CardElement } from './traits';

export function Cards() {
  const world = useWorld();
  const table = useRef<HTMLElement>(null);
  const hand = useQueryFirst(Hand, OrderedCards);
  // Membership and order changes publish a new ordered snapshot to React.
  const cards = useTrait(hand, OrderedCards);

  useEffect(() => {
    const fps = new Stats();
    fps.dom.style.pointerEvents = 'none';
    document.body.append(fps.dom);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    function syncMotion() {
      if (motion.matches) world.add(ReducedMotion);
      else world.remove(ReducedMotion);
    }
    function resize() {
      world.set(Viewport, { width: window.innerWidth, height: window.innerHeight });
    }
    function frame() {
      for (const system of schedule) system(world);
      fps.update();
      frameId = requestAnimationFrame(frame);
    }

    resize();
    syncMotion();
    motion.addEventListener('change', syncMotion);
    window.addEventListener('resize', resize);
    const detachInput = attachHandInput(world, table.current!);
    let frameId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(frameId);
      fps.dom.remove();
      motion.removeEventListener('change', syncMotion);
      window.removeEventListener('resize', resize);
      detachInput();
    };
  }, [world]);

  return (
    <main ref={table} className="spell-table" aria-label="Hand of spell cards">
      {cards?.map((card) => (
        <CardView key={card.id()} entity={card} />
      ))}
    </main>
  );
}

function CardView({ entity }: { entity: Entity }) {
  const card = useTrait(entity, Card);
  const isDragging = useHas(entity, Dragging);
  const attachElement = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      entity.add(CardElement(element));
      return () => {
        if (entity.isAlive()) entity.remove(CardElement);
      };
    },
    [entity]
  );

  if (!card) return null;
  const appearance = spellAppearance(card.name);
  return (
    <article
      ref={attachElement}
      tabIndex={0}
      aria-label={card.name}
      data-surface={appearance.surface}
      style={
        {
          ...cardSize,
          '--base': appearance.base,
          '--light': appearance.light,
          '--ink': appearance.ink,
        } as CSSProperties
      }
      className={isDragging ? 'card dragging' : 'card'}
    >
      <div className="card-face">
        <SpellArt entity={entity} appearance={appearance} />
        <div className="card-cost" aria-label={`Cost ${card.cost}`}>
          {card.cost}
        </div>
        <div className="card-copy">
          <div className="card-name">{card.name}</div>
          <div className="card-description">{card.description}</div>
        </div>
      </div>
    </article>
  );
}
