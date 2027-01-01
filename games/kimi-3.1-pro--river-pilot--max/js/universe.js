import { RNG, TAU, kepler } from "./util.js";

const FIRST = [
  "Aster",
  "Brig",
  "Cael",
  "Daro",
  "Eddi",
  "Fara",
  "Galen",
  "Helio",
  "Ilex",
  "Juno",
  "Kest",
  "Luma",
  "Mira",
  "Neso",
  "Ondo",
  "Pave",
  "Quill",
  "Rhea",
  "Sorrel",
  "Tala",
  "Ulan",
  "Vesper",
  "Wren",
  "Xeno",
  "Yara",
  "Zephyr",
];
const SECOND = [
  "Reach",
  "Drift",
  "Fall",
  "Rest",
  "Cross",
  "Haven",
  "Verge",
  "Garden",
  "Spindle",
  "Gate",
  "Cradle",
  "Expanse",
];
const MOONS = [
  "Mote",
  "Pip",
  "Lilt",
  "Nix",
  "Tarn",
  "Flicker",
  "Soot",
  "Glim",
  "Pebble",
  "Echo",
  "Rill",
  "Wisp",
];
const PALETTES = [
  ["#a8c9bd", "#477f79", "#233e46"],
  ["#e1b789", "#a76553", "#503844"],
  ["#96b9da", "#496896", "#283957"],
  ["#c4a9cf", "#745a89", "#3f355d"],
  ["#b9c98a", "#6c854f", "#384d3c"],
  ["#e1d2b1", "#9d876c", "#554c48"],
];

function makeBody(system, id, name, kind, props) {
  return {
    system: system.index,
    id,
    name,
    kind,
    spin: props.spin ?? 0.015,
    color: props.color ?? "#9fb7bd",
    palette: props.palette ?? PALETTES[0],
    ...props,
  };
}

/** Analytic elliptical two-body orbits. Every dynamic body is evaluated at the
 * same absolute simulation time by both flight and prediction code. */
export function orbitalState(
  body,
  time,
  parent = { x: 0, y: 0, vx: 0, vy: 0 },
) {
  if (!body.orbit)
    return { x: parent.x, y: parent.y, vx: parent.vx || 0, vy: parent.vy || 0 };
  const o = body.orbit;
  const n = TAU / o.period;
  const M = (o.phase + n * time) % TAU;
  const E = kepler(M, o.e);
  const c = Math.cos(E),
    s = Math.sin(E),
    root = Math.sqrt(1 - o.e * o.e);
  const localX = o.a * (c - o.e);
  const localY = o.a * root * s;
  const dE = n / (1 - o.e * c);
  const localVX = -o.a * s * dE;
  const localVY = o.a * root * c * dE;
  const co = Math.cos(o.node),
    si = Math.sin(o.node);
  return {
    x: parent.x + localX * co - localY * si,
    y: parent.y + localX * si + localY * co,
    vx: parent.vx + localVX * co - localVY * si,
    vy: parent.vy + localVX * si + localVY * co,
  };
}

export class Universe {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.systems = [];
    this.bodies = new Map();
    this.systemsById = new Map();
    this.ensureThrough(6);
  }

  ensureThrough(index) {
    while (this.systems.length <= index)
      this.generateSystem(this.systems.length);
  }

  generateSystem(index) {
    const rng = new RNG((this.seed ^ (index * 0x9e3779b9)) >>> 0);
    const angle = index * 2.399963229728653 + rng.range(-0.12, 0.12);
    const distanceFromOrigin =
      index === 0 ? 0 : 1350 * Math.sqrt(index) + rng.range(-90, 90);
    const tier = index === 0 ? 0 : Math.floor(Math.sqrt(index)) + rng.int(0, 1);
    const system = {
      index,
      id: `s${index}`,
      name:
        index === 0
          ? "The First Light"
          : `${rng.pick(FIRST)} ${rng.pick(SECOND)}`,
      x: Math.cos(angle) * distanceFromOrigin,
      y: Math.sin(angle) * distanceFromOrigin,
      tier,
      bodies: [],
      radius: 850 + Math.min(tier * 22, 280),
    };
    const starKind =
      tier > 4 && rng.next() < 0.24
        ? "neutron"
        : tier > 2 && rng.next() < 0.35
          ? "blue"
          : rng.next() < 0.25
            ? "red"
            : "amber";
    const starData = {
      amber: ["#ffd49a", 42, 240000, 5200, 1.9],
      red: ["#ff997d", 56, 290000, 3400, 1.55],
      blue: ["#c3dbff", 48, 390000, 9200, 3.0],
      neutron: ["#b5ecff", 17, 560000, 18000, 6.0],
    }[starKind];
    const star = makeBody(
      system,
      `${system.id}-star`,
      index === 0 ? "Solace" : rng.pick(FIRST),
      "star",
      {
        x: system.x,
        y: system.y,
        radius: starData[1],
        mu: starData[2],
        color: starData[0],
        temperature: starData[3],
        heatRadius: starData[4],
        starKind,
        spin: 0,
        description:
          starKind === "neutron"
            ? "Pulsar · lethal radiation"
            : `${starKind} primary · high energy`,
      },
    );
    system.star = star;
    system.bodies.push(star);
    this.bodies.set(star.id, star);
    const count = index === 0 ? 3 : rng.int(3, 5);
    for (let p = 0; p < count; p++) {
      const orbitRadius =
        index === 0
          ? [300, 490, 710][p]
          : 260 +
            p * (175 + rng.range(-18, 25)) +
            rng.range(0, 80) +
            Math.min(tier * 14, 120);
      const radius =
        index === 0 ? [22, 30, 37][p] : rng.range(17, 42 + Math.min(tier, 12));
      const gravity =
        index === 0
          ? [9.3, 8.2, 7.1][p]
          : rng.range(5.4, 11.8 + Math.min(tier * 0.4, 4.5));
      const id = `${system.id}-p${p}`;
      const name =
        index === 0
          ? ["Haven", "Cinder", "Iona"][p]
          : `${rng.pick(FIRST)} ${["I", "II", "III", "IV", "V"][p]}`;
      const phase = index === 0 ? [0.28, 2.8, 4.85][p] : rng.range(0, TAU);
      const mu = gravity * radius * radius;
      const period = TAU * Math.sqrt(orbitRadius ** 3 / star.mu);
      const port = index === 0 || p === 0 || rng.next() < 0.65;
      const planet = makeBody(system, id, name, "planet", {
        radius,
        mu,
        orbit: {
          a: orbitRadius,
          e:
            index === 0
              ? [0.012, 0.035, 0.018][p]
              : rng.range(0, Math.min(0.1 + tier * 0.006, 0.19)),
          phase,
          node: rng.range(0, TAU),
          period,
        },
        parentId: star.id,
        palette: index === 0 ? PALETTES[p] : rng.pick(PALETTES),
        spin: rng.range(0.012, 0.035) * (rng.next() < 0.5 ? -1 : 1),
        port,
        services: ["fuel", "repair"],
        upgrades: port && (p === 0 || rng.next() < 0.55),
        ring:
          p === count - 1 && (index === 0 || rng.next() < 0.48)
            ? { inner: radius * 1.55, outer: radius * 2.25 }
            : null,
        description: port
          ? index === 0 && p === 0
            ? "Independent shipyards · full service"
            : "Civilian port · fuel & repairs"
          : "Uncharted shore · field depot",
      });
      system.bodies.push(planet);
      this.bodies.set(id, planet);
      const moonCount =
        index === 0 ? [1, 1, 2][p] : rng.next() < 0.6 ? rng.int(1, 2) : 0;
      for (let m = 0; m < moonCount; m++) {
        const moonRadius = index === 0 && p === 0 ? 9 : rng.range(5, 10.5);
        const moonOrbit =
          index === 0 && p === 0
            ? 75
            : radius + moonRadius + rng.range(15, 34) + m * 18;
        const moonMu =
          index === 0 && p === 0
            ? 110
            : rng.range(4.5, 7.5) * moonRadius * moonRadius;
        const moon = makeBody(
          system,
          `${id}m${m}`,
          index === 0 && p === 0 ? "Mote" : rng.pick(MOONS),
          "moon",
          {
            radius: moonRadius,
            mu: moonMu,
            parentId: id,
            palette: PALETTES[(p + m + 2) % PALETTES.length],
            spin: rng.range(-0.04, 0.04),
            orbit: {
              a: moonOrbit,
              e: index === 0 && p === 0 ? 0.015 : rng.range(0, 0.055),
              phase: index === 0 && p === 0 ? 1.7 : rng.range(0, TAU),
              node: index === 0 && p === 0 ? -1.7 - 0.87 : rng.range(0, TAU),
              period: TAU * Math.sqrt(moonOrbit ** 3 / mu),
            },
            port: index === 0 && p === 0,
            services: ["fuel", "repair"],
            upgrades: false,
            description:
              index === 0 && p === 0
                ? "Relay moon · safe harbor"
                : "Remote landing site · field depot",
          },
        );
        system.bodies.push(moon);
        this.bodies.set(moon.id, moon);
      }
    }
    this.systems.push(system);
    this.systemsById.set(system.id, system);
    this.forecastCache = null;
    return system;
  }

  sampleSystem(system, time, output = new Map()) {
    // Within one predicted step, gravity and swept collision need exactly the
    // same geometry. Reuse only that ephemeral forecast, never the live clock.
    const bucket = this.forecastCache?.get(Math.round(time * 60));
    if (bucket?.has(system.id)) return bucket.get(system.id);
    if (this.forecastCache && !bucket)
      this.forecastCache.set(Math.round(time * 60), new Map());
    output.clear();
    for (const body of system.bodies) {
      const parent = body.parentId
        ? output.get(body.parentId)
        : { x: system.x, y: system.y, vx: 0, vy: 0 };
      output.set(body.id, orbitalState(body, time, parent));
    }
    if (this.forecastCache)
      this.forecastCache.get(Math.round(time * 60)).set(system.id, output);
    return output;
  }

  sample(time) {
    const result = new Map();
    for (const system of this.systems) {
      const states = this.sampleSystem(system, time);
      for (const [id, state] of states) result.set(id, state);
    }
    return result;
  }

  body(id) {
    return this.bodies.get(id);
  }
  systemForBody(id) {
    return this.systems[this.bodies.get(id)?.system || 0];
  }

  relevantSystems(position, margin = 1800) {
    return this.systems.filter(
      (s) => Math.hypot(position.x - s.x, position.y - s.y) < s.radius + margin,
    );
  }

  nearestSystem(position) {
    let best = this.systems[0],
      score = Infinity;
    for (const s of this.systems) {
      const d = Math.hypot(position.x - s.x, position.y - s.y) / s.radius;
      if (d < score) {
        best = s;
        score = d;
      }
    }
    return best;
  }

  /** Generate another safe spiral of systems before the ship reaches the edge. */
  maintain(position) {
    const farthest = this.systems.reduce(
      (m, s) => Math.max(m, Math.hypot(s.x, s.y)),
      0,
    );
    if (Math.hypot(position.x, position.y) + 1800 > farthest)
      this.ensureThrough(this.systems.length + 3);
  }
}
