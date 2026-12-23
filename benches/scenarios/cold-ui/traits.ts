import { trait } from 'koota';

export const File = trait({ name: '', size: 0 });
export const Progress = trait({ value: 0 });
export const IsSelected = trait();
export const IsSyncing = trait();
