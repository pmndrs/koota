//! A uniform grid over points on a plane, for finding what is near something.
//!
//! The grid has a fixed capacity and allocates nothing, so it can sit in a scratch block. Clear
//! it, insert every point, build it, then ask what is near a position. All zero bytes are a valid
//! empty grid.

use crate::math::Float;
use crate::Entity;

/// One thing in the grid. The radius is the caller's to use, for example in an overlap test.
#[derive(Clone, Copy)]
#[repr(C)]
pub struct Point {
    pub entity: Entity,
    pub x: f32,
    pub y: f32,
    pub radius: f32,
}

/// `CAPACITY` points hashed into `BUCKETS` cells. `BUCKETS` must be below 65536.
#[repr(C)]
pub struct Grid<const CAPACITY: usize, const BUCKETS: usize> {
    cell: f32,
    len: u32,
    /// Where each bucket's points start in `points`, and how many it has.
    starts: [u32; BUCKETS],
    counts: [u32; BUCKETS],
    /// The bucket of each inserted point, until the build sorts them.
    buckets: [u16; CAPACITY],
    inserted: [Point; CAPACITY],
    points: [Point; CAPACITY],
}

impl<const CAPACITY: usize, const BUCKETS: usize> Grid<CAPACITY, BUCKETS> {
    #[inline(always)]
    fn bucket(cell_x: i32, cell_y: i32) -> usize {
        let hash =
            (cell_x as u32).wrapping_mul(73_856_093) ^ (cell_y as u32).wrapping_mul(19_349_663);
        hash as usize % BUCKETS
    }

    #[inline(always)]
    fn cell_of(&self, value: f32) -> i32 {
        (value / self.cell).floor() as i32
    }

    /// Empties the grid and sets the size of a cell. Pick the largest distance asked about, so
    /// a question touches a few cells.
    pub fn clear(&mut self, cell: f32) {
        self.cell = if cell > 0.0 { cell } else { 1.0 };
        self.len = 0;
        self.counts = [0; BUCKETS];
    }

    /// Adds a point. Returns false when the grid is full, and the point is left out.
    #[inline]
    pub fn insert(&mut self, entity: Entity, x: f32, y: f32, radius: f32) -> bool {
        let index = self.len as usize;
        if index >= CAPACITY {
            return false;
        }
        let bucket = Self::bucket(self.cell_of(x), self.cell_of(y));
        self.buckets[index] = bucket as u16;
        self.inserted[index] = Point {
            entity,
            x,
            y,
            radius,
        };
        self.counts[bucket] += 1;
        self.len += 1;
        true
    }

    /// Sorts the inserted points by cell. Call it once after the last insert.
    pub fn build(&mut self) {
        let mut start = 0;
        for bucket in 0..BUCKETS {
            self.starts[bucket] = start;
            start += self.counts[bucket];
            // Reused as the fill position of the bucket below.
            self.counts[bucket] = 0;
        }
        for index in 0..self.len as usize {
            let bucket = self.buckets[index] as usize;
            let at = (self.starts[bucket] + self.counts[bucket]) as usize;
            self.points[at] = self.inserted[index];
            self.counts[bucket] += 1;
        }
    }

    pub fn len(&self) -> usize {
        self.len as usize
    }

    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// Calls `f` with every point whose cell lies within `distance` of the position. Points
    /// from further away can come along, so test the distance you care about.
    #[inline]
    pub fn near(&self, x: f32, y: f32, distance: f32, mut f: impl FnMut(&Point)) {
        let (min_x, max_x) = (self.cell_of(x - distance), self.cell_of(x + distance));
        let (min_y, max_y) = (self.cell_of(y - distance), self.cell_of(y + distance));

        // Two cells can share a bucket, and each bucket is visited once.
        let mut visited = [0u16; 16];
        let mut seen = 0;
        let cells = (max_x - min_x + 1) as i64 * (max_y - min_y + 1) as i64;
        if cells > visited.len() as i64 {
            // A question this wide covers most of the grid anyway.
            for point in &self.points[..self.len as usize] {
                f(point);
            }
            return;
        }

        for cell_y in min_y..=max_y {
            for cell_x in min_x..=max_x {
                let bucket = Self::bucket(cell_x, cell_y);
                if visited[..seen].contains(&(bucket as u16)) {
                    continue;
                }
                visited[seen] = bucket as u16;
                seen += 1;

                let start = self.starts[bucket] as usize;
                let end = start + self.counts[bucket] as usize;
                for point in &self.points[start..end] {
                    f(point);
                }
            }
        }
    }
}
