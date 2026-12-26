import { identifier, trait } from 'koota';

export const Name = identifier();
export const IsPlayer = trait();
export const Gun = trait({ cooldown: 0 });
