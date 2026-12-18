import { frame } from '@koota/wasm';
import { applyForces } from './systems/apply-forces.rs';
import { avoidEdges } from './systems/avoid-edges.rs';
import { moveBoids } from './systems/move-boids.rs';
import { syncConfig } from './systems/sync-config';
import { updateAlignment } from './systems/update-alignment';
import { updateCoherence } from './systems/update-coherence';
import { updateNeighbors } from './systems/update-neighbors';
import { updateSeparation } from './systems/update-separation';
import { updateTime } from './systems/update-time';

// One list in both languages. The three Rust systems at the end run as a single call into Wasm.
export const simulate = frame(
  updateTime,
  syncConfig,
  updateNeighbors,
  updateCoherence,
  updateSeparation,
  updateAlignment,
  avoidEdges,
  applyForces,
  moveBoids
);

// Editing the list above swaps it into the running simulation instead of reloading the page.
if (import.meta.hot) {
  import.meta.hot.accept((next) => {
    if (next) simulate.adopt(next.simulate);
  });
}
