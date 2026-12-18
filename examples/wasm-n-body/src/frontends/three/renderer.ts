import { trait } from 'koota';
import * as THREE from 'three';
import { scene } from './scene';

// The view systems import these, so they live apart from the entry module. An entry that its own
// imports point back at can be evaluated twice when the dev server reloads the page.

// Renderer
export const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

// Camera
export const frustumSize = 8000;
const aspect = window.innerWidth / window.innerHeight;
export const camera = new THREE.OrthographicCamera(
  (-frustumSize * aspect) / 2,
  (frustumSize * aspect) / 2,
  frustumSize / 2,
  -frustumSize / 2,
  0.1,
  500
);
camera.userData.frustumSize = frustumSize;
camera.userData.aspect = aspect;

// Three resources as a world trait
export const Three = trait(() => ({ renderer, camera, scene }));
