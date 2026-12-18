//! Float math for a module without std. Stable core has no `sqrt` or rounding, so these go
//! through the SIMD instructions, which LLVM folds back to their scalar forms.

use core::arch::wasm32::*;

/// The methods std adds to floats, for code that reads the same in a `no_std` module.
pub trait Float: Copy {
    fn sqrt(self) -> Self;
    fn floor(self) -> Self;
    fn ceil(self) -> Self;
    fn trunc(self) -> Self;
    fn round_ties_even(self) -> Self;
    fn hypot(self, other: Self) -> Self;
}

macro_rules! float {
    ($ty:ident, $splat:ident, $extract:ident, $sqrt:ident, $floor:ident, $ceil:ident, $trunc:ident, $nearest:ident) => {
        impl Float for $ty {
            #[inline(always)]
            fn sqrt(self) -> Self {
                $extract::<0>($sqrt($splat(self)))
            }

            #[inline(always)]
            fn floor(self) -> Self {
                $extract::<0>($floor($splat(self)))
            }

            #[inline(always)]
            fn ceil(self) -> Self {
                $extract::<0>($ceil($splat(self)))
            }

            #[inline(always)]
            fn trunc(self) -> Self {
                $extract::<0>($trunc($splat(self)))
            }

            #[inline(always)]
            fn round_ties_even(self) -> Self {
                $extract::<0>($nearest($splat(self)))
            }

            #[inline(always)]
            fn hypot(self, other: Self) -> Self {
                (self * self + other * other).sqrt()
            }
        }
    };
}

float!(
    f32,
    f32x4_splat,
    f32x4_extract_lane,
    f32x4_sqrt,
    f32x4_floor,
    f32x4_ceil,
    f32x4_trunc,
    f32x4_nearest
);
float!(
    f64,
    f64x2_splat,
    f64x2_extract_lane,
    f64x2_sqrt,
    f64x2_floor,
    f64x2_ceil,
    f64x2_trunc,
    f64x2_nearest
);
