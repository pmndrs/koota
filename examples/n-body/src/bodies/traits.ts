import { f32, f64, trait } from 'koota';

const body = {
  position: f32([0, 0]),
  velocity: f32([0, 0]),
  mass: f64(0),
  radius: f32(0),
  acceleration: f64([0, 0]),
};

// The central mass has a row of its own and owns a table of orbiters.
export const Body = trait(body);
export const Orbiters = trait([body]);
