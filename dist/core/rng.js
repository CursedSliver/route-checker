/**
 * Exact port of the seedrandom implementation embedded in Cookie Clicker
 * v2.058 at `cookieclicker-src/main.js:793` (David Bau's seedrandom, ARC4
 * variant used by the game).
 *
 * The game seeds its deterministic spell RNG with:
 *
 *     Math.seedrandom(Game.seed + '/' + M.spellsCastTotal)
 *
 * then calls `Math.random()`. We only need the generator; no global Math
 * mutation is performed here.
 *
 * Why port instead of using a package?  Seedrandom versions differ subtly in
 * their key-mixing and discard behaviour.  This port mirrors the exact
 * minified implementation shipped in `main.js`, and is checked against the
 * game's reference vectors in tests/core.test.mjs.
 */
const WIDTH = 256;
const MASK = 255;
const BITS = 6;
const RANDOM_BITS = 52;
const RANDOM_MAX = Math.pow(2, RANDOM_BITS); // 2^52
const RANDOM_LIMIT = 2 * RANDOM_MAX; // 2^53
const BASE = Math.pow(WIDTH, BITS); // 256^6
/**
 * RC4 / ARC4 stream generator, matching the `k` function in main.js:793.
 * The constructor runs the KSA and then discards 256 output bytes, exactly as
 * the minified game code does.
 */
class ARC4 {
    s = new Array(WIDTH);
    i = 0;
    j = 0;
    constructor(key) {
        const s = this.s;
        for (let i = 0; i < WIDTH; i++)
            s[i] = i;
        const keyLength = key.length;
        let j = 0;
        for (let i = 0; i < WIDTH; i++) {
            const t = s[i];
            j = (j + s[i] + key[i % keyLength]) & MASK;
            s[i] = s[j];
            s[j] = t;
        }
        this.i = 0;
        this.j = 0;
        // `(e.g=function(a){...})(d)` in the game code discards 256 bytes.
        this.generate(WIDTH);
    }
    /**
     * Returns `count` bytes packed big-endian into a JavaScript number, mirroring
     * the game's `g` function: b = S[i=j&f+1]; c = c*256 + S[j&(S[i]+b)].
     */
    generate(count) {
        const s = this.s;
        let result = 0;
        let i = this.i;
        let j = this.j;
        for (let k = 0; k < count; k++) {
            i = (i + 1) & MASK;
            const si = s[i];
            j = (j + si) & MASK;
            const sj = s[j];
            s[i] = sj;
            s[j] = si;
            const t = (si + sj) & MASK;
            result = result * WIDTH + s[t];
        }
        this.i = i;
        this.j = j;
        return result;
    }
}
/**
 * `mixkey` from main.js:793. The game passes an empty array as the key, so for
 * seeds shorter than 256 characters the key is simply the seed's character
 * codes; a longer seed wraps and mixes via `smear ^= 19 * key[idx]`.
 */
function mixKey(seed, key) {
    let smear = 0;
    for (let index = 0; index < seed.length; index++) {
        const idx = index & MASK;
        const ch = seed.charCodeAt(index);
        // Reading an unset element in the game is `undefined`, and
        // `smear ^= 19 * undefined` evaluates to 0. Before the first wrap every
        // slot is unset, so `?? 0` reproduces it exactly; after a wrap the slot is
        // always set.
        const current = key[idx] ?? 0;
        smear = (smear ^ (19 * current)) | 0;
        key[idx] = (smear + ch) & MASK;
    }
}
/**
 * Returns a `Math.random`-compatible function seeded with `seed`, matching the
 * game's `Math.seedrandom(seed)` behaviour.
 *
 * The closure mirrors the game's random function:
 *
 *   for (a = q.g(6), b = 256^6, c = 0; a < 2^52;)
 *       a = (a + c) * 256, b *= 256, c = q.g(1);
 *   for (; a >= 2^53;) a /= 2, b /= 2, c >>>= 1;
 *   return (a + c) / b;
 *
 * (The game's `h = Math.pow(2, f)` is 2^52 and `i = 2 * h` is 2^53.)
 */
export function seededRandom(seed) {
    const key = [];
    mixKey(seed, key);
    const arc4 = new ARC4(key);
    return function random() {
        let a = arc4.generate(BITS);
        let b = BASE;
        let c = 0;
        while (a < RANDOM_MAX) {
            a = (a + c) * WIDTH;
            b *= WIDTH;
            c = arc4.generate(1);
        }
        while (a >= RANDOM_LIMIT) {
            a /= 2;
            b /= 2;
            c >>>= 1;
        }
        return (a + c) / b;
    };
}
/**
 * Convenience wrapper: seed for a particular cast count, matching
 * `Math.seedrandom(Game.seed + '/' + M.spellsCastTotal)`.
 */
export function seededRandomForCast(seed, castCount) {
    return seededRandom(`${seed}/${castCount}`);
}
/**
 * The first `n` draws for a seed, useful for tests and debugging.
 */
export function randomDraws(seed, n) {
    const rng = seededRandom(seed);
    const out = [];
    for (let i = 0; i < n; i++)
        out.push(rng());
    return out;
}
//# sourceMappingURL=rng.js.map