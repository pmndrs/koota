import { required, trait } from 'koota';
import type { Pool } from './pool';

export const Workers = trait(required<Pool>());
