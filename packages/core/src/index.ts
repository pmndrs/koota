// @ts-nocheck
import './build-flags';
export * from './small/index';
import { $internal } from './internal';
export { $internal };
export { getEntityId, unpackEntity } from './entity/handle';
export { fromStandardSchema } from './storage/from-standard-schema';
export { required } from './storage/schema';
export { setColumnStagger } from './storage/columns';
export { f16, f32, f64, i8, i16, i32, u8, u16, u32 } from './storage/numeric';
export const isOrderedTrait = (trait) => trait[$internal]?.kind === 'ordered';
