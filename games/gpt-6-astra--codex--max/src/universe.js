export const TAU = Math.PI * 2;
export function random(seed) {
  let n = seed >>> 0;
  return () => {
    n += 0x6d2b79f5;
    let t = n;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const names = [
  "Peregrine",
  "Lacuna",
  "Vesper",
  "Palinode",
  "Saffron",
  "Halcyon",
  "Stillwater",
  "Cinder",
  "Caldera",
  "Aster",
  "Undertow",
  "Daybreak",
  "Solace",
  "Cerulean",
  "Fallow",
];
const planetNames = [
  "Avel",
  "Serein",
  "Ochre",
  "Kestrel",
  "Iona",
  "Tarn",
  "Bramble",
  "Nacre",
  "Lowell",
  "Sable",
  "Tessera",
  "Juniper",
  "Cairn",
  "Oriel",
  "Haven",
];
const colors = [
  ["#729b87", "#294b42"],
  ["#c18c6d", "#573f3d"],
  ["#8e9eac", "#3e4b65"],
  ["#b7aa79", "#5c5845"],
  ["#ad8190", "#503646"],
];

export class Universe {
  constructor(seed) {
    this.seed = seed;
    this.systems = new Map();
    this.bodies = new Map();
    this.forceRegions = new Map();
    this.active = [];
    this.ensure(0);
  }
  ensure(index) {
    // Four systems in each direction cover the smooth gravity falloff.
    for (let i = Math.max(0, index - 4); i <= index + 4; i++)
      if (!this.systems.has(i)) this.generate(i);
    const hill = (b) =>
      b.parent ? b.orbit * Math.cbrt(b.mu / (3 * b.parent.mu)) : Infinity;
    this.active = [...this.systems.values()]
      .filter((s) => Math.abs(s.index - index) <= 4)
      .flatMap((s) => s.bodies)
      .sort((a, b) => hill(b) - hill(a));
    this.forceRegions.set(index, this.active);
    return this.systems.get(index);
  }
  generate(index) {
    const rng = random(this.seed + index * 93187);
    const scale = 1 + Math.min(index, 20) * 0.055;
    const cx = index * 10800,
      cy =
        index === 0
          ? 0
          : Math.sin(index * 0.73 + (this.seed % 1000) * 0.001) * 3200;
    const system = {
      index,
      id: `s${index}`,
      name:
        index === 0
          ? "Peregrine"
          : `${names[Math.floor(rng() * names.length)]} ${index + 1}`,
      x: cx,
      y: cy,
      radius: 3100 * scale,
      scale,
      bodies: [],
      visited: false,
    };
    const add = (b) => {
      const base = b.name;
      let suffix = 2;
      while (system.bodies.some((other) => other.name === b.name))
        b.name = base + " " + suffix++;
      b.system = index;
      b.seed = Math.floor(rng() * 1e9);
      b.spin = rng() * TAU;
      b.features = Array.from({ length: 19 }, () => ({
        a: rng() * TAU,
        r: Math.sqrt(rng()) * 0.89,
        s: 0.025 + rng() * 0.09,
      }));
      system.bodies.push(b);
      this.bodies.set(b.id, b);
      return b;
    };
    const star = add({
      id: `${index}:star`,
      name: index === 0 ? "Peregrine" : system.name.split(" ")[0],
      kind: "star",
      x: cx,
      y: cy,
      radius: (105 + rng() * 25) * scale,
      mu: 3600000 * scale ** 3,
      color: "#e9ba78",
      dark: "#a45f34",
      mass: "1.00 S",
      hazard: "Stellar heat",
      services: [],
    });
    const make = (
      slot,
      parent,
      orbit,
      radius,
      mu,
      phase,
      name,
      kind,
      color,
      services,
      extra = {},
    ) =>
      add({
        id: `${index}:${slot}`,
        name,
        kind,
        parent,
        orbit,
        radius,
        mu,
        phase,
        omega: Math.sqrt(parent.mu / orbit ** 3),
        color: color[0],
        dark: color[1],
        mass: (mu / star.mu).toFixed(4) + " S",
        services,
        ...extra,
      });
    const phase = index === 0 ? 2.36 + (rng() - 0.5) * 0.45 : rng() * TAU;
    const home = make(
      "home",
      star,
      1080 * scale,
      100 * scale,
      130000 * scale ** 2,
      phase,
      index === 0
        ? "Verdant"
        : planetNames[Math.floor(rng() * planetNames.length)],
      "planet",
      colors[index % colors.length],
      ["Fuel", "Repair", "Outfitter"],
      {
        description: "A warm landing light in a very large dark.",
        outfitter: ["engine", "tank", "computer", "legs", "shield", "sail"],
        safe: true,
      },
    );
    const moon = make(
      "moon",
      home,
      255 * scale,
      27 * scale,
      10000 * scale ** 2,
      index === 0 ? -0.95 + (rng() - 0.5) * 0.2 : rng() * TAU,
      index === 0
        ? "Morrow"
        : planetNames[Math.floor(rng() * planetNames.length)] + " Minor",
      "moon",
      ["#acb8b2", "#495d59"],
      ["Fuel", "Repair"],
      { description: "A quiet relay. The kettle is always on." },
    );
    const inner = make(
      "inner",
      star,
      570 * scale,
      48 * scale,
      60000 * scale ** 2,
      phase + 2.2,
      index === 0
        ? "Ember"
        : planetNames[Math.floor(rng() * planetNames.length)],
      "planet",
      colors[1],
      ["Fuel", "Repair", "Outfitter"],
      {
        hazard: index > 1 ? "Radiation" : null,
        description: "The refinery pays well. Mind the solar weather.",
        outfitter: ["engine", "shield", "tank"],
      },
    );
    const outer = make(
      "outer",
      star,
      2230 * scale,
      148 * scale,
      480000 * scale ** 2,
      phase + 2.7 + (rng() - 0.5) * 0.6,
      index === 0
        ? "Ossuary"
        : planetNames[Math.floor(rng() * planetNames.length)],
      "planet",
      colors[3],
      ["Fuel", "Repair", "Outfitter"],
      {
        rings: true,
        hazard: "Debris belt",
        description: "Old mining rings. A surprisingly good café.",
        outfitter: ["tank", "computer", "legs", "shield", "sail"],
      },
    );
    make(
      "ice",
      outer,
      430 * scale,
      36 * scale,
      12000 * scale ** 2,
      rng() * TAU,
      index === 0
        ? "Wisp"
        : planetNames[Math.floor(rng() * planetNames.length)] + " B",
      "moon",
      colors[2],
      ["Fuel", "Repair"],
      { description: "The last supply depot before the open dark." },
    );
    if (index > 0) {
      const depth = Math.min(index, 16);
      for (const b of system.bodies) {
        if (b.kind === "star") continue;
        // Keep launch refuges dependable; let frontier destinations vary.
        const variation = 0.9 + rng() * 0.2;
        b.radius *= variation;
        b.mu *= variation * variation;
        if (b !== home) {
          b.orbit *= 0.9 + rng() * 0.2;
          b.phase = rng() * TAU;
        }
        if (b === outer) b.mu *= 1 + depth * 0.085;
        if (b === inner) b.mu *= 1 + depth * 0.045;
        b.omega = Math.sqrt(b.parent.mu / b.orbit ** 3);
        b.mass = (b.mu / star.mu).toFixed(4) + " S";
      }
      if (index % 3 === 0) {
        system.mood = "The irradiated reaches";
        star.color = "#b9cfd2";
        star.hazard = "Stellar heat";
      } else if (index % 3 === 1) system.mood = "The copper frontier";
      else system.mood = "The silent belt";
    }
    system.star = star;
    system.home = home;
    system.moon = moon;
    system.inner = inner;
    system.outer = outer;
    this.systems.set(index, system);
    return system;
  }
  get(id) {
    return this.bodies.get(id);
  }
  state(body, time, cache = new Map()) {
    if (cache.has(body.id)) return cache.get(body.id);
    let p;
    if (!body.parent)
      p = { x: body.x, y: body.y, vx: 0, vy: 0, ax: 0, ay: 0, body };
    else {
      const origin = this.state(body.parent, time, cache),
        a = body.phase + time * body.omega,
        c = Math.cos(a),
        s = Math.sin(a),
        r = body.orbit,
        w = body.omega;
      p = {
        x: origin.x + c * r,
        y: origin.y + s * r,
        vx: origin.vx - s * r * w,
        vy: origin.vy + c * r * w,
        ax: origin.ax - c * r * w * w,
        ay: origin.ay - s * r * w * w,
        body,
      };
    }
    cache.set(body.id, p);
    return p;
  }
  sample(time, nearX) {
    let bodies = this.active;
    if (nearX !== undefined) {
      const index = Math.max(0, Math.round(nearX / 10800));
      if (!this.forceRegions.has(index)) {
        const list = [];
        for (let i = Math.max(0, index - 4); i <= index + 4; i++) {
          if (!this.systems.has(i)) this.generate(i);
          list.push(...this.systems.get(i).bodies);
        }
        const hill = (b) =>
          b.parent ? b.orbit * Math.cbrt(b.mu / (3 * b.parent.mu)) : Infinity;
        this.forceRegions.set(
          index,
          list.sort((a, b) => hill(b) - hill(a)),
        );
      }
      bodies = this.forceRegions.get(index);
    }
    const cache = new Map();
    return bodies.map((b) => this.state(b, time, cache));
  }
}
