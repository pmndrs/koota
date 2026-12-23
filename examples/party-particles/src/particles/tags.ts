import { trait } from 'koota';

// Vary each particle's trait set so that recycling exercises different combinations.
export const tags = Array.from({ length: 100 }, () => trait());
