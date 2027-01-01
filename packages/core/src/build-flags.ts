declare const process: { env: { NODE_ENV?: string } };

// Development checks follow NODE_ENV, which a bundler replaces with a constant, so a production
// build drops their code. The flags come before anything else in the bundle, since esbuild folds
// a constant only when no other statement runs ahead of it.
export const assertsEnabled = process.env.NODE_ENV !== 'production';
export const warningsEnabled = process.env.NODE_ENV !== 'production';
