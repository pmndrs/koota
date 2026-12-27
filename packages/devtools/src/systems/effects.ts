import { $internal, type Trait } from '@koota/core';
import type { System } from './recording';

/** What the code of a system does to traits, with that of the functions it calls. */
export interface Effects {
  gets: Set<Trait>;
  sets: Set<Trait>;
  adds: Set<Trait>;
  removes: Set<Trait>;
}

/** What the code of one function names, by what it does with it. Not all of it has to be a trait. */
type Report = () => Partial<Record<keyof Effects | 'calls', unknown[]>>;

/** The koota Vite plugin has functions tell what they do. A set of actions tells it by command. */
function getReport(made: unknown, command?: string): Report | undefined {
  const told = (made as Record<symbol, any> | null | undefined)?.[Symbol.for('koota.effects')];
  return command === undefined ? told : told?.[command];
}

/** The code can name something that is gone by now, such as the entity of a destroyed world. */
function ask(report: Report): ReturnType<Report> {
  try {
    return report();
  } catch {
    return {};
  }
}

/** A relation and an identifier keep what they store in a trait, and a pair belongs to one. */
function toTrait(named: any): Trait | undefined {
  const made = named?.relation ?? named?.identifier ?? named;
  const internal = typeof made === 'function' ? made[$internal] : undefined;
  return internal && (internal.trait ?? made);
}

/**
 * Reads what a system does from its code, by following its calls from function to function. A
 * system that it calls answers for itself. Nobody knows without the plugin.
 */
export function readEffects(system: System): Effects | undefined {
  const report = getReport(system);
  if (report === undefined) return undefined;
  const effects: Effects = {
    gets: new Set(),
    sets: new Set(),
    adds: new Set(),
    removes: new Set(),
  };

  const seen = new Set<Report>();
  const follow = (report: Report | undefined) => {
    if (typeof report !== 'function' || seen.has(report)) return;
    seen.add(report);
    const { calls = [], ...named } = ask(report);
    for (const kind of Object.keys(named) as (keyof Effects)[]) {
      for (const trait of named[kind]!.map(toTrait)) if (trait) effects[kind].add(trait);
    }
    for (const called of calls) {
      if (Array.isArray(called)) follow(getReport(called[0], called[1]));
      // The plugin names a system, and no plain function.
      else if (!(called as Partial<System> | null)?.meta) follow(getReport(called));
    }
  };
  follow(report);
  return effects;
}
