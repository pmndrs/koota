// Palette order matches the material functions in the fragment shader.
const materials = [
  { spell: 'Fireball', surface: 'agate', base: '#923f32', light: '#ffc294', ink: '#fff5df' },
  { spell: 'Ice Lance', surface: 'glass', base: '#83b5ae', light: '#e0f1db', ink: '#123834' },
  { spell: 'Polymorph', surface: 'twill', base: '#657748', light: '#c0cb83', ink: '#182311' },
  {
    spell: 'Arcane Intellect',
    surface: 'engraving',
    base: '#58466e',
    light: '#c8a9df',
    ink: '#fff2ff',
  },
  { spell: 'Frostbolt', surface: 'mineral', base: '#285681', light: '#93d1ea', ink: '#f0faff' },
  { spell: 'Mirror Image', surface: 'nacre', base: '#bd879d', light: '#ffdec6', ink: '#3c1c30' },
  { spell: 'Flamestrike', surface: 'end-grain', base: '#be873e', light: '#f9d58a', ink: '#352312' },
];

export function spellAppearance(name: string) {
  const pattern = Math.max(
    0,
    materials.findIndex((material) => material.spell === name)
  );
  return { ...materials[pattern], pattern };
}
