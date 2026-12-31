import type { Rng } from '../core/rng.ts';
import { TAU } from '../core/math.ts';
import type { Atmosphere, Body, BodyKind, Look, Terrain } from '../sim/body.ts';

type Range = readonly [number, number];

/** The recipe for one type of world. */
interface TerrainRecipe {
  radius: Range;
  /** Gravity at the surface. */
  gravity: Range;
  air?: { height: Range; drag: Range; color: string; chance: number };
  surfaceHeat?: number;
  palettes: ReadonlyArray<readonly [base: string, dark: string, light: string]>;
}

/**
 * Radii and gravities are chosen together so that a low orbit takes 20 to 35
 * seconds everywhere: big worlds are strong, small ones are gentle.
 */
export const TERRAINS: Record<Exclude<Terrain, 'none'>, TerrainRecipe> = {
  rock: {
    radius: [80, 115], gravity: [5.5, 8],
    palettes: [['#8d8478', '#5b544c', '#b5aa9a'], ['#7f8790', '#50565e', '#a9b2ba'], ['#97796a', '#5f4a40', '#c09f8c']],
  },
  terra: {
    radius: [145, 175], gravity: [9, 10.5],
    air: { height: [34, 42], drag: [0.003, 0.004], color: '#8fd0e0', chance: 1 },
    palettes: [['#4f8a8b', '#6f9a5e', '#d8d9b0'], ['#47799a', '#7d9b62', '#e0dcc0']],
  },
  desert: {
    radius: [140, 190], gravity: [9.5, 12],
    air: { height: [22, 32], drag: [0.001, 0.002], color: '#e9b98a', chance: 0.7 },
    palettes: [['#c98b55', '#9a5f3b', '#e6bd86'], ['#c7a264', '#94713f', '#ead09a'], ['#b8694c', '#823f30', '#dc9a78']],
  },
  ice: {
    radius: [105, 150], gravity: [6, 9],
    palettes: [['#b9ccd6', '#8aa3b4', '#e8f1f3'], ['#a8c4c9', '#7596a4', '#dcebea']],
  },
  ocean: {
    radius: [150, 200], gravity: [10, 12],
    air: { height: [40, 55], drag: [0.004, 0.006], color: '#7fb7e6', chance: 1 },
    palettes: [['#2f6690', '#214a6c', '#6fa3c4'], ['#2f7f86', '#1f5a63', '#79b9b6']],
  },
  lava: {
    radius: [105, 145], gravity: [9, 12],
    surfaceHeat: 3,
    palettes: [['#5a3a38', '#ff7a3c', '#7d504a'], ['#46373d', '#ff9248', '#6b4f56']],
  },
  toxic: {
    radius: [150, 185], gravity: [12, 15],
    air: { height: [60, 80], drag: [0.007, 0.010], color: '#c6d468', chance: 1 },
    palettes: [['#a9a44d', '#7a7836', '#d0cc7e'], ['#8c9a4f', '#616d37', '#bac982']],
  },
  iron: {
    radius: [110, 145], gravity: [22, 28],
    palettes: [['#5d6470', '#3d434d', '#8b94a3'], ['#6b5f63', '#463d42', '#998a8f']],
  },
  crystal: {
    radius: [70, 90], gravity: [9, 12],
    palettes: [['#8b6fb0', '#5f4a85', '#c9b1e6'], ['#5f9fa8', '#3e6f7d', '#b1e3e2']],
  },
  gas: {
    radius: [250, 340], gravity: [17, 23],
    air: { height: [70, 95], drag: [0.0010, 0.0016], color: '#e6cfa6', chance: 1 },
    palettes: [['#c9a27a', '#a87a58', '#e7cfa8'], ['#7f9cb8', '#5f7b9b', '#b4cad9'], ['#b88a94', '#8f6470', '#dcbabd'], ['#8fa88a', '#6b8568', '#c4d4b6']],
  },
  metal: {
    radius: [19, 23], gravity: [2, 2.4],
    palettes: [['#c9c4b4', '#8c8778', '#efe9d6']],
  },
};

export interface BodyInit {
  name: string;
  kind: BodyKind;
  terrain: Terrain;
  radius: number;
  gravity: number;
  look: Look;
  atmosphere?: Atmosphere | null;
  spin?: number;
  spinPhase?: number;
  landable?: boolean;
  surfaceHeat?: number;
}

/** Makes a body without a place. The system builder gives it an id and an orbit. */
export function makeBody(init: BodyInit): Body {
  return {
    id: '',
    index: -1,
    name: init.name,
    kind: init.kind,
    terrain: init.terrain,
    systemId: '',
    parent: null,
    children: [],
    orbit: null,
    radius: init.radius,
    mu: init.gravity * init.radius * init.radius,
    influence: 0,
    atmosphere: init.atmosphere ?? null,
    spin: init.spin ?? 0,
    spinPhase: init.spinPhase ?? 0,
    landable: init.landable ?? true,
    surfaceHeat: init.surfaceHeat ?? 0,
    radiation: null,
    port: null,
    star: null,
    look: init.look,
  };
}

/** Rolls a world of the given terrain. Moons use the same recipes at a smaller size. */
export function makeWorld(
  rng: Rng, name: string, kind: BodyKind, terrain: Exclude<Terrain, 'none'>,
  size?: { radius: number; gravity: number },
): Body {
  const recipe = TERRAINS[terrain];
  const radius = size?.radius ?? rng.range(...recipe.radius);
  const gravity = size?.gravity ?? rng.range(...recipe.gravity);
  const [base, dark, light] = rng.pick(recipe.palettes);
  let atmosphere: Atmosphere | null = null;
  if (recipe.air && !size && rng.chance(recipe.air.chance)) {
    atmosphere = {
      height: rng.range(...recipe.air.height),
      drag: rng.range(...recipe.air.drag),
      color: recipe.air.color,
    };
  }
  // The surface moves at about one metre per second: visible, but easy to land on.
  const spin = (rng.range(0.5, 1.3) / radius) * (rng.chance(0.15) ? 1 : -1);
  return makeBody({
    name, kind, terrain, radius, gravity, atmosphere,
    spin: kind === 'giant' ? spin * 6 : spin,
    spinPhase: rng.range(0, TAU),
    landable: kind !== 'giant',
    surfaceHeat: recipe.surfaceHeat ?? 0,
    look: { seed: rng.int(1, 1e9), base, dark, light },
  });
}
