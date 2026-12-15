import { f64, i32, trait } from 'koota';

export const GravityTree = trait();
export const GravityPoint = trait({ mass: f64.shared(0) });

// Each node represents its bodies by their total mass and center of mass.
export const GravityNode = trait({
  mass: f64.shared(0),
  comX: f64.shared(0),
  comY: f64.shared(0),
  comZ: f64.shared(0),
  // The opening test uses the wider of the original cube and the refitted box.
  width: f64.shared(0),
  // Independent branches first, then their parents. Each batch ends just past its root.
  postorder: i32.shared(0),
  batchEnd: i32.shared(0),
});
