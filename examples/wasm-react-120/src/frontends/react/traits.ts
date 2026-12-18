import { required, trait } from 'koota';

/** The element a view draws a ball with. A system writes the ball's transform into its style. */
export const Ref = trait(required<HTMLDivElement>());
