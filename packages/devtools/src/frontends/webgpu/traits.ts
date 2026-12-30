import { type Entity, f32, f64, trait } from '@koota/core';
import type { measureCard } from './measure-card';
import type { GraphRenderer } from './renderer';

/** On a graph that is drawn. */
export const Renderer = trait(() => null as unknown as GraphRenderer);
/** The element that lies over the node that is hovered, for what is told of it. */
export const Marker = trait(() => null as HTMLElement | null);
/** What the view slides from and to since when: how far to the right and down it is, and its scale. */
export const ViewSlide = trait({ from: f64([0, 0, 1]), to: f64([0, 0, 1]), start: 0 });
/** The room that the view was made for. */
export const LastRoom = trait({ width: 0, height: 0 });

/** The corner to keep under the pointer through the next layout of a card. */
export const HoldHeader = trait({ right: 0, top: 0 }).setStorage('sparse');

/** Where a node slides from and to, in the layout of the shader. */
export const Slide = trait({ path: f32([0, 0, 0, 0]) });
/** When a node starts to slide, and what it or a link fades from and to since when. */
export const Timing = trait({ value: f32([0, 0, 0, 0]) });

/** A node that is a circle: one entity, or a group of them that cannot be told apart. */
export const Circle = trait(() => ({
  label: '',
  /** What is written below it. */
  lines: [] as string[],
  /** What is told of it while the mouse is on it. */
  title: '',
  detail: '',
  entity: undefined as Entity | undefined,
  /** The user has picked it out of its group. */
  isPinned: false,
}));

/** A node that is a card, with a row for each thing it names. */
export const Card = trait(() => ({
  /** How much of its bar is filled and how long the bar is, both relative to the longest one. */
  used: 0,
  room: 0,
  label: '',
  capacityLabel: '',
  /** What it says without any rows. */
  emptyLabel: '',
  /** What is told of it while the mouse rests on it. */
  title: '',
  rows: [] as ReturnType<typeof measureCard>['rows'],
  full: null as ReturnType<typeof measureCard>['full'],
  more: null as ReturnType<typeof measureCard>['more'],
  /** What is told of the button that unfolds it. */
  moreTitle: '',
}));
