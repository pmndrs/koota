import { relation, trait, type Entity } from 'koota';

/** A piece of the map that is built and replaced as a whole. */
export const Tile = trait();
/** From a polygon to its tile, which takes its polygons along when it is destroyed. */
export const PartOf = relation({ exclusive: true, autoDestroy: 'orphan' });
/** A polygon to walk on, with its place on the map and what it costs to enter. */
export const Polygon = trait({ place: 0, cost: 1 });

/** From a polygon to one beside it, with what it costs to go there and where to cross over. */
export const LinksTo = relation({ store: { cost: 1, x: 0, z: 0 } });

/** The same links as rows of one table that the world owns. The rows of a polygon sit together. */
export const Links = trait([{ to: 0 as Entity, cost: 1, x: 0, z: 0 }]);
/** Where the rows of a polygon are in `Links`. */
export const LinkRows = trait({ first: 0, count: 0 });

export const Position = trait({ x: 0, z: 0 });
/** The polygons an agent walks along and how far it is, between two places on the map. */
export const Route = trait(() => ({ polygons: [] as Entity[], step: 0, home: 0, goal: 0 }));
