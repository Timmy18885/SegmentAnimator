//! The random numbers of a stroke: Knuth's lagged Fibonacci generator with the short lags libmypaint uses
//! (`rng-double.c`, public domain), so that a brush scatters its dabs as MyPaint does.

const KK: usize = 10;
const LL: usize = 7;
const QUALITY: usize = 19;
const TT: i32 = 7;

fn mod_sum(x: f64, y: f64) -> f64 {
    let sum = x + y;
    sum - sum.trunc()
}

#[derive(Clone, Debug)]
pub struct Rng {
    state: [f64; KK],
    buffer: [f64; QUALITY],
    next: usize,
}

impl Rng {
    pub fn new(seed: u32) -> Rng {
        let mut u = [0.0f64; KK + KK - 1];
        let ulp = (1.0 / (1u64 << 30) as f64) / (1u64 << 22) as f64;
        let seed = (seed & 0x3fff_ffff) as i64;
        let mut ss = 2.0 * ulp * (seed + 2) as f64;
        for v in u.iter_mut().take(KK) {
            *v = ss;
            ss += ss;
            if ss >= 1.0 {
                ss -= 1.0 - 2.0 * ulp;
            }
        }
        u[1] += ulp;
        let mut s = seed;
        let mut t = TT - 1;
        while t != 0 {
            for j in (1..KK).rev() {
                u[j + j] = u[j];
                u[j + j - 1] = 0.0;
            }
            for j in (KK..=KK + KK - 2).rev() {
                u[j - (KK - LL)] = mod_sum(u[j - (KK - LL)], u[j]);
                u[j - KK] = mod_sum(u[j - KK], u[j]);
            }
            if s & 1 == 1 {
                for j in (1..=KK).rev() {
                    u[j] = u[j - 1];
                }
                u[0] = u[KK];
                u[LL] = mod_sum(u[LL], u[KK]);
            }
            if s != 0 {
                s >>= 1;
            } else {
                t -= 1;
            }
        }
        let mut rng = Rng { state: [0.0; KK], buffer: [0.0; QUALITY], next: KK };
        rng.state[KK - LL..].copy_from_slice(&u[..LL]);
        rng.state[..KK - LL].copy_from_slice(&u[LL..KK]);
        for _ in 0..10 {
            rng.fill(&mut u);
        }
        rng
    }

    fn fill(&mut self, out: &mut [f64]) {
        let n = out.len();
        out[..KK].copy_from_slice(&self.state);
        for j in KK..n {
            out[j] = mod_sum(out[j - KK], out[j - LL]);
        }
        let mut j = n;
        for i in 0..KK {
            self.state[i] = mod_sum(out[j - KK], if i < LL { out[j - LL] } else { self.state[i - LL] });
            j += 1;
        }
    }

    /// The next number in [0, 1).
    pub fn next(&mut self) -> f64 {
        if self.next >= KK {
            let mut buffer = self.buffer;
            self.fill(&mut buffer);
            self.buffer = buffer;
            self.next = 0;
        }
        self.next += 1;
        self.buffer[self.next - 1]
    }

    /// Roughly Gaussian, mean 0 and variance 1 (`rand_gauss`).
    pub fn gauss(&mut self) -> f32 {
        let sum = self.next() + self.next() + self.next() + self.next();
        (sum * 1.732_050_807_57 - 3.464_101_615_14) as f32
    }
}
