// Adapted from the FPS panel in stats.js
// https://github.com/mrdoob/stats.js
// Copyright (c) 2009-2016 stats.js authors, MIT License

import type { TraitRecord } from 'koota';
import type { Fps } from './traits';

// The panel is 80 by 48 CSS pixels. Text fills the top 15 and the graph fills the rest.
export function createPanel() {
  const ratio = Math.round(window.devicePixelRatio) || 1;
  const canvas = document.createElement('canvas');
  canvas.width = 80 * ratio;
  canvas.height = 48 * ratio;
  canvas.style.cssText =
    'position:fixed;bottom:0;left:0;width:80px;height:48px;opacity:0.9;z-index:10000;pointer-events:none';

  const context = canvas.getContext('2d')!;
  context.scale(ratio, ratio);
  context.font = 'bold 9px Helvetica, Arial, sans-serif';
  context.textBaseline = 'top';

  context.fillStyle = '#002';
  context.fillRect(0, 0, 80, 48);
  context.fillStyle = '#0ff';
  context.fillText('FPS', 3, 2);
  context.globalAlpha = 0.1;
  context.fillRect(3, 15, 74, 30);

  return canvas;
}

export function drawPanel(canvas: HTMLCanvasElement, { rate, min, max }: TraitRecord<typeof Fps>) {
  const context = canvas.getContext('2d')!;
  const ratio = canvas.width / 80;

  context.globalAlpha = 1;
  context.fillStyle = '#002';
  context.fillRect(0, 0, 80, 15);
  context.fillStyle = '#0ff';
  context.fillText(`${Math.round(rate)} FPS (${Math.round(min)}-${Math.round(max)})`, 3, 2);

  // Scroll the graph left by a pixel, then draw the newest bar. A full bar is 100 FPS or more.
  context.drawImage(canvas, 4 * ratio, 15 * ratio, 73 * ratio, 30 * ratio, 3, 15, 73, 30);
  context.fillRect(76, 15, 1, 30);
  context.globalAlpha = 0.9;
  context.fillStyle = '#002';
  context.fillRect(76, 15, 1, Math.max(0, Math.round((1 - rate / 100) * 30)));
}
