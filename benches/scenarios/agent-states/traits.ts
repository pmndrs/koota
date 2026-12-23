import { relation, trait } from 'koota';

export const IsIdle = trait();
export const IsAlert = trait();
export const IsFleeing = trait();
export const states = [IsIdle, IsAlert, IsFleeing] as const;

export const IsSelected = trait();
export const Targeting = relation({ exclusive: true });
