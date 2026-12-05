/**
 * Entities in the world a bench builds. The default is the common app, which holds hundreds of
 * entities. A run with --size large is the rare large app, whose entities span sixteen pages and
 * no longer fit in the first level cache. Both are powers of two so a bench can wrap an index
 * with a mask. A bench states its other counts as shares of this one.
 */
export const COUNT = process.env.KOOTA_BENCH_SIZE === 'large' ? 16_384 : 512;
