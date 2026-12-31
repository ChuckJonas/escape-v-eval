import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game/game.ts';
import { flybyCeiling, makeContract, orbitCeiling } from '../src/game/missionGen.ts';
import { currentStep } from '../src/game/missions.ts';
import { install, remove, resaleValue, shipStats, startingLoadout, UPGRADES, upgrade } from '../src/game/upgrades.ts';
import { generateSystem } from '../src/gen/systemGen.ts';
import { clearAltitude } from '../src/nav/director.ts';
import { surfaceGravity } from '../src/sim/body.ts';
import { Universe } from '../src/sim/universe.ts';
import { landOn, run } from './helpers.ts';

function* systems(seeds: number[], reach: number) {
  for (const seed of seeds) {
    const universe = new Universe(seed, generateSystem);
    for (let i = -reach; i <= reach; i++) {
      for (let j = -reach; j <= reach; j++) yield { universe, system: universe.systemAt(i, j) };
    }
  }
}

test('the same seed makes the same universe', () => {
  const a = new Universe(42, generateSystem).systemAt(2, -1);
  const b = new Universe(42, generateSystem).systemAt(2, -1);
  assert.deepEqual(a.bodies.map((x) => [x.id, x.name, x.radius]), b.bodies.map((x) => [x.id, x.name, x.radius]));
});

test('every system can be lived in', () => {
  for (const { system } of systems([1, 2, 3], 6)) {
    const where = `${system.id} ${system.archetype}`;
    const ports = system.bodies.filter((b) => b.port);
    assert.ok(ports.length > 0, `${where}: a port`);
    assert.ok(ports.some((b) => b.port!.yard), `${where}: a yard`);
    assert.ok(system.gateway.port, `${where}: the gateway is a port`);
    // The starting ship can leave every port, even with cargo.
    for (const port of ports) assert.ok(surfaceGravity(port) < 17, `${where}: ${port.name}`);
  }
});

test('influences of planets do not overlap, and stay inside the system', () => {
  for (const { system } of systems([1, 2, 3], 6)) {
    const planets = system.planets.filter((b) => b.kind !== 'comet').sort((a, b) => a.orbit!.a - b.orbit!.a);
    planets.forEach((planet, i) => {
      const next = planets[i + 1];
      const where = `${system.id} ${system.archetype} ${planet.name}`;
      assert.ok(planet.influence > planet.radius * 1.9, `${where}: room to orbit`);
      assert.ok(planet.orbit!.a + planet.influence <= system.radius * 1.001, where);
      if (next) assert.ok(planet.orbit!.a + planet.influence <= next.orbit!.a - next.influence, where);
      for (const moon of planet.children) {
        assert.ok(moon.orbit!.a - moon.radius > planet.radius + (planet.atmosphere?.height ?? 0), `${where}: ${moon.name}`);
        assert.ok(moon.orbit!.a + moon.radius < planet.influence, `${where}: ${moon.name}`);
      }
    });
  }
});

test('systems do not touch each other', () => {
  const universe = new Universe(5, generateSystem);
  for (let i = -8; i <= 8; i++) {
    for (let j = -8; j <= 8; j++) {
      const system = universe.systemAt(i, j);
      for (const other of universe.neighbours(system)) {
        assert.ok(Math.hypot(other.x - system.x, other.y - system.y) > system.radius + other.radius);
      }
    }
  }
});

test('places are found again from their coordinates', () => {
  const universe = new Universe(6, generateSystem);
  for (let i = -20; i <= 20; i += 3) {
    for (let j = -20; j <= 20; j += 3) {
      const system = universe.systemAt(i, j);
      assert.equal(universe.closestSystem(system.x, system.y), system);
      assert.ok(universe.systemsNear(system.x + 800, system.y - 500).includes(system));
    }
  }
});

test('contracts ask for things that can be done', () => {
  for (const { universe, system } of systems([3, 4], 4)) {
    for (let n = 0; n < 12; n++) {
      const origin = n % 3 ? system.gateway : null;
      const mission = makeContract(universe, system, origin, 0, `test${n}`);
      if (!mission) continue;
      assert.ok(mission.reward >= 100, mission.title);
      assert.ok(mission.risk >= 1 && mission.risk <= 5, mission.title);
      for (const step of mission.steps) {
        assert.notEqual(step.kind, 'voyage');
        if (step.kind === 'voyage') continue;
        const body = universe.body(step.bodyId);
        if (step.kind === 'land') assert.ok(body.landable, mission.title);
        if (step.kind === 'orbit') {
          assert.equal(step.maxAltitude, orbitCeiling(body));
          assert.ok(step.maxAltitude > clearAltitude(body) + 4, `${mission.title}: ${step.maxAltitude}`);
        }
        if (step.kind === 'flyby') assert.ok(step.maxAltitude >= flybyCeiling(body) - 1 && step.maxAltitude > 0);
      }
    }
  }
});

test('a run always has a main mission, and it has a target', () => {
  const game = new Game(15);
  for (let i = 0; i < 25; i++) {
    const main = game.log.main;
    assert.ok(main);
    assert.ok(game.log.targetBody);
    // Finish the current step, whatever it is.
    const step = currentStep(main);
    const before = main.current;
    game.log.completeStep(main);
    assert.ok(main.current > before);
    assert.ok(step);
  }
  assert.ok(game.score > 0);
  assert.equal(game.log.active.filter((m) => m.kind === 'main').length, 1);
});

test('score counts all money earned, also after it is spent', () => {
  const game = new Game(16);
  game.log.completeStep(game.log.main);
  const { score } = game;
  assert.equal(score, 200);
  game.ship.fuel = 1;
  game.services.buyFuel(Infinity);
  assert.ok(game.money < 350);
  assert.equal(game.score, score);
});

test('every part changes the ship, and can be sold again', () => {
  for (const part of UPGRADES.filter((u) => u.price > 0)) {
    const loadout = startingLoadout();
    const before = shipStats(loadout);
    install(loadout, part.id);
    const after = shipStats(loadout);
    if (part.id !== 'computer') assert.notDeepEqual(after, before, part.name);
    assert.ok(resaleValue(part.id) > 0);
    remove(loadout, part.id);
    assert.deepEqual(shipStats(loadout), before, part.name);
    assert.equal(upgrade(part.id), part);
  }
});

test('running dry brings the drone, and it costs money', () => {
  const game = new Game(17);
  const body = game.system.bodies.find((b) => !b.port && b.landable)!;
  game.ship.landed = { bodyId: body.id, offset: 0 };
  game.ship.fuel = 0;
  const { money } = game;
  for (let i = 0; i < 60 * 25; i++) game.frame(1 / 60, { left: false, right: false, prograde: false, retrograde: false, engine: false, warp: false });
  assert.ok(game.ship.fuel > 2);
  assert.ok(game.money < money);
});

test('leaving a star early leads on with the letter, not back', () => {
  const game = new Game(18);
  const [star] = game.universe.neighbours(game.system);
  game.log.chooseStar(star!);
  assert.equal(game.log.targetBody, star!.gateway);
  (game as unknown as { enterSystem(s: typeof star): void }).enterSystem(star);
  assert.equal(game.log.main.title, 'Forwarding address');
  assert.deepEqual(currentStep(game.log.main), { kind: 'land', bodyId: star!.gateway.id });
});

test('a voyage goes on when it leads through a star that is known already', () => {
  const game = new Game(19);
  for (let i = 0; i < 3; i++) game.log.completeStep(game.log.main);
  const step = currentStep(game.log.main);
  assert.equal(step.kind, 'voyage');
  if (step.kind !== 'voyage') return;
  const star = game.universe.system(step.systemId);
  game.visited.add(star.id);
  (game as unknown as { enterSystem(s: typeof star): void }).enterSystem(star);
  const next = currentStep(game.log.main);
  assert.ok(next.kind === 'voyage' && next.systemId !== star.id);
});

test('nobody is stuck on a heavy world for ever', () => {
  const game = new Game(20);
  const iron = [...systems([20], 5)].flatMap(({ universe, system }) =>
    system.bodies.filter((b) => b.terrain === 'iron').map((b) => universe.body(b.id).id))[0]!;
  for (const id of ['engine-albatross', 'tank-leviathan', 'hull', 'leadcoat', 'heatshield', 'scoop']) {
    install(game.loadout, id);
  }
  game.applyLoadout();
  landOn(game, game.universe.body(iron), 1);
  for (let i = 0; i < 60 && game.ship.landed; i++) run(game, 1, { engine: true });
  assert.equal(game.ship.landed, null);
});

test('the home system is always complete', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const home = new Universe(seed, generateSystem).systemAt(0, 0);
    const kinds = home.bodies.map((b) => b.kind);
    assert.ok(kinds.includes('giant'), `seed ${seed}: a giant`);
    assert.ok(home.bodies.some((b) => b.parent?.kind === 'giant' && b.kind === 'moon'), `seed ${seed}: its moon`);
    assert.ok(home.bodies.some((b) => b.kind === 'planet' && b.port?.yard), `seed ${seed}: a yard`);
    assert.equal(home.gateway.terrain, 'terra');
  }
});
