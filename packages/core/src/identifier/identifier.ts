import { $internal } from '../internal';
import { createTraitDefinition, pairTraitAccessors } from '../trait/trait';
import type { Trait, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { lookupAllIdentifierScopes } from './lookup';
import {
  addIdentifierPair,
  canClaimIdentifier,
  emitIdentifierRemoval,
  isIdentifierQuiet,
  releaseIdentifier,
  releaseIdentifierTrait,
  removeDyingIdentifier,
  takeIdentifier,
} from './ownership';
import { rememberPendingScope, reserveKey } from './reservation';
import { moveScopedIdentifiers, releaseConflictingRootKeys, validateScopeMove } from './scope';
import type { Identifier, IdentifierKey, IdentifierOptions, IdentifierPair } from './types';

export const $identifier = Symbol('identifier');
export const $identifierPair = Symbol('identifierPair');

/**
 * An identifier called with a key, which code does for every lookup. The mark of a pair is on the
 * prototype for the reason TargetPair gives.
 */
class KeyPair<K extends IdentifierKey> {
  declare readonly [$identifierPair]: true;
  declare readonly identifier: Identifier<K>;
  declare readonly target: K;

  constructor(identifier: Identifier<K>, target: K) {
    this.identifier = identifier;
    this.target = target;
  }

  static {
    Object.defineProperty(this.prototype, $identifierPair, { value: true });
  }
}

export function identifier<K extends IdentifierKey = string>(
  options?: IdentifierOptions
): Identifier<K> {
  const result = defineIdentifier<K>(options);
  attachScope(result);
  return result;
}

export function defineIdentifier<K extends IdentifierKey>(
  options?: IdentifierOptions
): Identifier<K> {
  const scope = options?.scope;
  if (scope !== undefined && !scope[$internal].exclusive) {
    throw new Error('Koota: [IDENTIFIER_SCOPE] A scoping relation must be exclusive.');
  }
  const backing: Trait = createTraitDefinition({}, 'identifier', {
    ...pairTraitAccessors,
    // An identifier shares the id of its backing trait, so get reads the key as the trait's value.
    get: (ctx, eid) =>
      ctx.traitInstances[backing.id]!.identifier!.targets[eid >>> 10]?.[eid & 1023] as never,
  });
  const Identifier = Object.assign(
    (target: K): IdentifierPair<K> => {
      if (typeof target !== 'string' && (typeof target !== 'number' || !Number.isFinite(target))) {
        throw new Error('Koota: Identifier keys must be strings or finite numbers.');
      }
      return new KeyPair(Identifier, target);
    },
    {
      [$internal]: {
        trait: backing,
        sharedMask: backing[$internal].sharedMask,
        exclusive: options?.exclusive ?? true,
        scope,
        add: addIdentifierPair,
        take: takeIdentifier,
        canClaim: canClaimIdentifier,
        remove: releaseIdentifierTrait,
        emitRemoval: emitIdentifierRemoval,
        removeDying: removeDyingIdentifier,
        reserve: reserveKey,
        lookupScopes: lookupAllIdentifierScopes,
      },
    }
  ) as Identifier<K>;
  Object.defineProperties(Identifier, {
    [$identifier]: { value: true },
    id: { value: backing.id, enumerable: true },
  });
  backing[$internal].identifier = Identifier;
  backing[$internal].onRegister = registerIdentifier;
  backing[$internal].isQuiet = isIdentifierQuiet;
  backing[$internal].release = releaseIdentifier;
  return Identifier;
}

export function attachScope(value: Identifier) {
  const scope = value[$internal].scope;
  if (scope === undefined) return;
  const relation = scope[$internal];
  (relation.scopedIdentifiers ??= []).push(value);
  relation.scoping ??= {
    validateMove: validateScopeMove,
    move: moveScopedIdentifiers,
    releaseConflicts: releaseConflictingRootKeys,
    remember: rememberPendingScope,
  };
}

export /* @inline @pure */ function isIdentifier(value: unknown): value is Identifier {
  return !!(value as Identifier | null | undefined)?.[$identifier];
}

export /* @inline @pure */ function isIdentifierPair(value: unknown): value is IdentifierPair {
  return !!(value as IdentifierPair | null | undefined)?.[$identifierPair];
}

function registerIdentifier(_ctx: WorldContext, instance: TraitInstance) {
  const scoped = instance.trait[$internal].identifier![$internal].scope !== undefined;
  instance.identifier = {
    targets: [],
    owners: new Map(),
    scopes: scoped ? new Map() : undefined,
    scopeTargets: scoped ? [] : undefined,
    scopeOwners: scoped ? [] : undefined,
    positions: undefined,
    queries: new Map(),
  };
}
