import type { Body } from './body.ts';
import { DT } from './constants.ts';
import { orbitPosition } from './orbit.ts';

const CHUNK_BITS = 9;
const CHUNK_STEPS = 1 << CHUNK_BITS;
const CHUNK_MASK = CHUNK_STEPS - 1;

/**
 * Positions of every body of one star system at every physics step, computed
 * in chunks when first asked for. The flight and the predictions read the
 * same numbers, which is why a coasting ship follows its path exactly.
 */
export class Ephemeris {
  /** After seek(), body i is at data[base + 2i], data[base + 2i + 1]. */
  data: Float64Array = new Float64Array(0);
  base = 0;

  private readonly bodies: Body[];
  private readonly centerX: number;
  private readonly centerY: number;
  private readonly stride: number;
  private readonly chunks = new Map<number, Float64Array>();
  private currentChunk = NaN;

  constructor(bodies: Body[], centerX: number, centerY: number) {
    this.bodies = bodies;
    this.centerX = centerX;
    this.centerY = centerY;
    this.stride = bodies.length * 2;
  }

  seek(step: number): void {
    const chunk = step >> CHUNK_BITS;
    if (chunk !== this.currentChunk) {
      let data = this.chunks.get(chunk);
      if (!data) {
        data = this.compute(chunk);
        this.chunks.set(chunk, data);
      }
      this.data = data;
      this.currentChunk = chunk;
    }
    this.base = (step & CHUNK_MASK) * this.stride;
  }

  /** Frees the positions of the distant past. */
  forgetBefore(step: number): void {
    const oldest = (step >> CHUNK_BITS) - 1;
    for (const chunk of this.chunks.keys()) {
      if (chunk < oldest) this.chunks.delete(chunk);
    }
    this.currentChunk = NaN;
  }

  private compute(chunk: number): Float64Array {
    const { bodies, stride, centerX, centerY } = this;
    const data = new Float64Array(CHUNK_STEPS * stride);
    const first = chunk * CHUNK_STEPS;
    for (let s = 0; s < CHUNK_STEPS; s++) {
      const time = (first + s) * DT;
      const row = s * stride;
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i]!;
        const at = row + i * 2;
        if (body.orbit) orbitPosition(body.orbit, time, data, at);
        // Parents always come before their children in the list.
        const parentAt = body.parent ? row + body.parent.index * 2 : -1;
        data[at]! += parentAt >= 0 ? data[parentAt]! : centerX;
        data[at + 1]! += parentAt >= 0 ? data[parentAt + 1]! : centerY;
      }
    }
    return data;
  }
}
