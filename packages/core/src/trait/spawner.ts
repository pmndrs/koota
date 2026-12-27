import { compileFunction } from '../compile-function';
import { $identifier } from '../identifier/identifier';
import type { Identifier } from '../identifier/types';
import { $internal } from '../internal';
import { $relation } from '../relation/relation';
import type { Relation } from '../relation/types';
import type { Trait } from './types';

/**
 * A trait spawned bare, with one value, or with a literal that has the fields named. A machine is
 * spawned bare. A relation or an identifier stands for a pair of it, which is the value itself.
 */
export type SpawnTerm =
  Trait | [trait: Trait] | [trait: Trait, ...fields: string[]] | [pairs: Relation | Identifier];

/** One spawn in the app's source. Each world compiles it for its own columns. */
export type SpawnSite = {
  id: number;
  /** The trait behind each term. */
  traits: Trait[];
  /** Source of the value each trait is given, by the names in params, or undefined for a bare one. */
  values: ({ source: string; fields: Map<string, string> | undefined } | undefined)[];
  /** The names of the values, each after a comma. */
  params: string;
};

let siteId = 0;

function isPairMaker(term: Trait | Relation | Identifier): term is Relation | Identifier {
  return $relation in term || $identifier in term;
}

/**
 * The code the Vite plugin puts in place of world.spawn(...) when every argument names a trait, a
 * machine or a pair. It takes the world and then the values, so no trait makes a config that spawn
 * has to match and unpack. It is no public API.
 *
 * World.spawn itself runs the first spawn in each world, which registers the traits. It also
 * takes a spawn that has to wait for a walk or a hook and one that places a trait stored by
 * entity id. What is no world gets the call as it was written. Every build spawns this way, so
 * development runs the code production does.
 */
export function createSpawner(...terms: SpawnTerm[]) {
  const named = terms.map((term) => (Array.isArray(term) ? term[0] : term));
  const traits = named.map((term) => (isPairMaker(term) ? term[$internal].trait : term));
  let count = 0;
  const values: SpawnSite['values'] = terms.map((term) => {
    if (!Array.isArray(term)) return undefined;
    if (term.length === 1) return { source: `a${count++}`, fields: undefined };
    const fields = new Map((term.slice(1) as string[]).map((field) => [field, `a${count++}`]));
    const entries = Array.from(fields, ([field, param]) => `${JSON.stringify(field)}: ${param}`);
    return { source: `{ ${entries.join(', ')} }`, fields };
  });
  const params = Array.from({ length: count }, (_, i) => `, a${i}`).join('');
  const configs = values.map((value, t) => {
    if (value === undefined) return `traits[${t}]`;
    return isPairMaker(named[t]) ? value.source : `[traits[${t}], ${value.source}]`;
  });
  const site: SpawnSite = { id: siteId++, traits, values, params };
  const spawn = `world.spawn(${configs.join(', ')})`;
  return compileFunction(
    'internal',
    'traits',
    'site',
    `function spawn(world, ctx${params}) {
      var entity = ${spawn};
      if (ctx !== undefined && ctx.spawnPlans.spawners[${site.id}] === undefined) ctx.compileSpawner(ctx, site);
      return entity;
    }
    return function (world${params}) {
      var ctx = world[internal], compiled;
      return ctx !== undefined && ctx.deferDepth === 0 && (compiled = ctx.spawnPlans.spawners[${site.id}])
        ? compiled(ctx${params})
        : spawn(world, ctx${params});
    };`
  )($internal, traits, site);
}
