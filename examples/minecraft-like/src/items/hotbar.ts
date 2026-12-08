export const hotbar = ['block', 'hammer'] as const;
export type ItemKind = (typeof hotbar)[number];
