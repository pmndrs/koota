import { R, Self, system } from 'koota';
import { PAIR_SOFTENING } from '../black-holes/config';
import { BlackHole } from '../black-holes/traits';
import { Mass, Position, Velocity } from '../bodies/traits';
import { Star } from '../stars/traits';
import { G } from '../units';
import { NUCLEAR_RADIUS, NuclearMember } from './traits';

/**
 * Stars can form locally or arrive with infalling clusters. See Neumayer, Seth & Böker
 * (2020), §§7.2–7.3. Their Eq. 1 describes a population trend. Each nucleus here is
 * measured from its stars. https://doi.org/10.1007/s00159-020-00125-0
 * Dehnen (1993) gives analytic density profiles for comparison. The stellar particles
 * determine the spatial distribution here. https://doi.org/10.1093/mnras/265.1.250
 *
 * Count stars with negative specific energy in the hole's rest frame. For the point-mass
 * calculation see Merritt, Schnittman & Komossa (2009), Appendix A, https://arxiv.org/abs/0809.5046
 * and O'Leary & Loeb (2009) on stars bound to a moving hole, https://arxiv.org/abs/0809.4262
 * Here the potential uses softened gravity and the hole's dynamical mass. Assign overlaps
 * to the strongest binding so each star contributes its current mass once.
 */
export const measureNuclei = system((world) => {
  const hosts = world
    .query(BlackHole, Position, Velocity, Mass)
    .toArray()
    .map((entity) => ({
      entity,
      id: entity.get(BlackHole)!.id,
      center: entity.get(Position)!,
      velocity: entity.get(Velocity)!,
      mu: G * entity.get(Mass)!.value,
      nuclearMass: 0,
    }));
  world
    .query(Star, Position, Velocity, Mass)
    .select(R(Position, Velocity, Mass), Self)
    .each((at, velocity, mass, star) => {
      let owner;
      let binding = 0;
      for (const host of hosts) {
        const r2 =
          (at.x - host.center.x) ** 2 + (at.y - host.center.y) ** 2 + (at.z - host.center.z) ** 2;
        if (r2 > NUCLEAR_RADIUS ** 2) continue;
        const speed2 =
          (velocity.x - host.velocity.x) ** 2 +
          (velocity.y - host.velocity.y) ** 2 +
          (velocity.z - host.velocity.z) ** 2;
        const energy = host.mu / Math.sqrt(r2 + PAIR_SOFTENING ** 2) - 0.5 * speed2;
        if (energy > binding || (owner && energy === binding && host.id < owner.id)) {
          owner = host;
          binding = energy;
        }
      }
      if (!owner) {
        if (star.has(NuclearMember)) star.remove(NuclearMember);
        return;
      }
      owner.nuclearMass += mass.value;
      const member = star.get(NuclearMember);
      if (!member) star.add(NuclearMember({ host: owner.id }));
      else if (member.host !== owner.id) star.set(NuclearMember, { host: owner.id });
    });
  for (const { entity, nuclearMass } of hosts) entity.set(BlackHole, { nuclearMass });
});
