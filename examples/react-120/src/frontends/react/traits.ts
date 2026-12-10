import { required, trait } from 'koota';

export const BallElement = trait(required<HTMLDivElement>());
