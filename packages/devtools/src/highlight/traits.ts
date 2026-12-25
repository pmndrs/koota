import { type Entity, machine, required, trait } from '@koota/core';

export const PointsNowhere = trait();
/** The mouse is on a part of the panel that stands for the entity. */
export const PointsFromPanel = trait({ entity: required<Entity>() });
/** The app tagged the entity as hovered. */
export const PointsFromApp = trait({ entity: required<Entity>() });
export const Pointer = machine({
  states: { nowhere: PointsNowhere, fromPanel: PointsFromPanel, fromApp: PointsFromApp },
  initial: PointsNowhere,
});

/** The panel shares what it points at with the app. Without it the app has no tags of the devtools. */
export const IsFollowing = trait();

/** On the world of the app that is followed. */
export const Connection = trait(() => ({
  stop: () => {},
  /** Whether the app has reset the world since it was last asked, which drops every hook. */
  hasReset: () => false as boolean,
}));
