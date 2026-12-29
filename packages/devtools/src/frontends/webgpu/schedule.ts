import { system } from '@koota/core';
import { layOut } from '../../graph/layout';
import { dimOthers, fitView, settle } from '../../graph/systems';
import { drawCards } from './cards';
import { drawCircles } from './circles';
import {
  clearInstances,
  drawFrame,
  fitCanvas,
  placeMarker,
  sendInstances,
  slideNodes,
  slideView,
} from './systems';

/** Prepares what the next frames draw, after the graph has changed. */
export const updateGraph = system((world, now: number, density: number) => {
  layOut(world);
  settle(world);
  fitView(world);
  dimOthers(world);
  slideNodes(world, now);
  slideView(world, now);
  fitCanvas(world, density);
  clearInstances(world);
  drawCircles(world);
  drawCards(world);
  sendInstances(world);
});

export const renderFrame = system((world, now: number, density: number) => {
  drawFrame(world, now, density);
  placeMarker(world, now);
});
