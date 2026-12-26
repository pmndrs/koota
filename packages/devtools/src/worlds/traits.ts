import { identifier, ordered, relation, trait, type World } from '@koota/core';

/** A world of the app. The devtools have an entity for each one they can inspect. */
export const AppWorld = trait(() => null as unknown as World);
export const AppWorldId = identifier<number>();

/** From a world of the app to the panel that can inspect it. */
export const ListedIn = relation({ exclusive: true });
/** The worlds of a panel in the order the app gave them. */
export const AppWorlds = ordered(ListedIn);

/** From the panel to the world it looks into. */
export const Inspects = relation({ exclusive: true });
/** The panel is in use, so it follows the world it looks into. Without it the app is left alone. */
export const IsFollowing = trait();
