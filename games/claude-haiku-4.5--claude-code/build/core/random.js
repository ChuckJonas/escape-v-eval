// Seeded random number generator for reproducible universe generation
export class SeededRandom {
    constructor(seed) {
        this.seed = seed | 0;
    }
    next() {
        this.seed = (this.seed * 9301 + 49297) % 233280;
        return this.seed / 233280;
    }
    range(min, max) {
        return Math.floor(this.next() * (max - min) + min);
    }
    choice(arr) {
        return arr[this.range(0, arr.length)];
    }
    shuffle(arr) {
        const result = [...arr];
        for (let i = result.length - 1; i > 0; i--) {
            const j = this.range(0, i + 1);
            [result[i], result[j]] = [result[j], result[i]];
        }
        return result;
    }
    boolean(chance = 0.5) {
        return this.next() < chance;
    }
    gaussian() {
        // Box-Muller transform
        const u1 = this.next();
        const u2 = this.next();
        return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    }
}
