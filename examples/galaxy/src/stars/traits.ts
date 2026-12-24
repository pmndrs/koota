import { f64, trait } from 'koota';

// One gas particle forms a stellar population with a single model age. Its stars need
// not remain bound to each other. Real star formation is hierarchical and even one
// young cluster can have an age gradient, as seen in Orion and NGC 2024.
// Krumholz, McKee & Bland-Hawthorn (2019) https://arxiv.org/abs/1812.01615
// Getman, Feigelson & Kuhn (2014) https://arxiv.org/abs/1403.2742
// Age is in Myr, birth mass in solar masses and metals the initial metal mass fraction.
// Birth radius is the parent gas kernel radius in kpc at collapse.
export const Star = trait({ age: f64(0), birthMass: f64(0), birthRadius: f64(0), metals: f64(0) });

// The star clusters whose massive stars blew up this step, where they were
export const Supernovae = trait(() => [] as { x: number; y: number; z: number; mass: number }[]);
