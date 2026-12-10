import { vec2, vec3 } from 'math';
import { GRAVITY } from './config';
import { Color, Position, Velocity } from './traits';

const fountains = [
  {
    x: -104,
    direction: 1,
    colors: [
      [255, 78, 112],
      [255, 147, 83],
      [255, 215, 111],
    ],
  },
  {
    x: 104,
    direction: -1,
    colors: [
      [78, 235, 209],
      [96, 179, 255],
      [184, 149, 255],
    ],
  },
] as const;

function randomBetween(min: number, max: number) {
  return min + Math.random() * (max - min);
}

export function fountainLaunch(seconds: number, floor: number, start: 'at-nozzle' | 'in-flight') {
  const fountain = fountains[Math.floor(Math.random() * fountains.length)];
  // As one stream rises, the other eases down.
  const wave = Math.sin((2 * Math.PI * seconds) / 16);
  const lift = randomBetween(162, 182) + fountain.direction * 41 * wave;
  const [r, g, b] = fountain.colors[Math.floor(Math.random() * fountain.colors.length)];

  const nozzleHeight = randomBetween(26, 42);
  let age = 0;
  if (start === 'in-flight') {
    // Seed the full flight, including pieces about to land and feed the next launches.
    const landingSpeed = Math.sqrt(lift * lift + 2 * GRAVITY * nozzleHeight);
    age = randomBetween(0, (lift + landingSpeed) / GRAVITY);
  }
  const vx = fountain.direction * randomBetween(30, 75);
  const x = fountain.x + randomBetween(-9, 9) + vx * age;
  const y = floor + nozzleHeight + lift * age - 0.5 * GRAVITY * age * age;
  return [
    Position({ value: vec3.fromValues(x, y, randomBetween(-50, 50)) }),
    Velocity({ value: vec2.fromValues(vx, lift - GRAVITY * age) }),
    Color({ rgb: vec3.fromValues(r, g, b) }),
  ] as const;
}
