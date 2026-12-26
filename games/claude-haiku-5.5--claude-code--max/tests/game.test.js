// Game-level rules: the real frame loop, guidance, missions, money and the score.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../js/game/game.js';
import { rewardFor } from '../js/game/missions.js';
import { SIM, STORAGE_KEY } from '../js/core/config.js';

const SEED = 4242;

/** Advance by `seconds` of game time, one fixed step per call (a 1x frame each). */
function run(game, seconds) {
  const n = Math.round(seconds / SIM.STEP);
  for (let i = 0; i < n; i++) game.advance(SIM.STEP, false);
}

/** A run that has just taken off from Outpost Halo: 2 s of engine, then released. */
function airborneAtHalo() {
  const g = new Game(SEED);
  g.startRun(SEED);
  g.controls.engine = true;
  run(g, 2);
  g.controls.engine = false;
  return g;
}

test('a takeoff from Outpost Halo does not land there again', () => {
  const g = airborneAtHalo();
  assert.equal(g.ship.landed, null, 'the ship left the surface');
  for (let i = 0; i < 60 / SIM.STEP; i++) {
    g.advance(SIM.STEP, false);
    if (g.ship.landed || g.ship.dead) break;
  }
  assert.equal(g.ship.landed, null, 'still flying a minute later');
  assert.equal(g.ship.dead, false, 'not destroyed in that minute');
});

/** Fly 10 s of game time with the engine on for the first 2 s, at a given frame rate. */
function flyTenSeconds(fps) {
  const g = new Game(SEED);
  g.startRun(SEED);
  const frames = Math.round(10 * fps);
  for (let i = 0; i < frames; i++) {
    g.controls.engine = i / fps < 2;
    g.advance(1 / fps, false);
  }
  return { steps: Math.round(g.elapsed / SIM.STEP), x: g.ship.x, y: g.ship.y, fuel: g.ship.fuel };
}

test('the same game time gives the same result at 30, 60 and 240 frames per second', () => {
  const runs = [30, 60, 240].map(flyTenSeconds);
  const ref = runs[0];
  for (const r of runs) {
    assert.ok(Math.abs(r.steps - 300) <= 1, `${r.steps} steps in 10 s`);
    assert.ok(Math.abs(r.x - ref.x) < 1e-6 && Math.abs(r.y - ref.y) < 1e-6, 'same position');
    assert.ok(Math.abs(r.fuel - ref.fuel) < 1e-9, 'same fuel');
  }
});

test('closing speed is positive while the distance to the target shrinks', () => {
  const g = airborneAtHalo();
  g.setTarget({ type: 'body', index: g.system.indexOf('planet1'), label: 'Marrow' });
  run(g, 0.5);
  const a = { ...g.guide.target };
  run(g, 1);
  const b = g.guide.target;
  const distanceRate = (b.dist - a.dist) / 1; // km/s, averaged over the second
  // closing is minus the rate the distance changes, so the two must agree in sign and size.
  assert.equal(Math.sign(a.closing), -Math.sign(distanceRate), `closing ${a.closing}, rate ${distanceRate}`);
  const meanClosing = (a.closing + b.closing) / 2;
  assert.ok(Math.abs(-distanceRate - meanClosing) <= 0.02 * Math.abs(meanClosing) + 0.01);
});

test('a gate objective hands the next objective to the new sector', () => {
  const g = new Game(SEED);
  g.startRun(SEED);
  // Skip the tutorial: main objective step 3 is a gate.
  g.run.active = [];
  g.run.mainStep = 3;
  g.queueNextMain();
  const gateMission = g.run.active.find((m) => m.kind === 'gate');
  assert.ok(gateMission, 'a gate objective is active');
  g.run.target = { type: 'mission', id: gateMission.id };

  const gate = g.system.gates.find((x) => x.kind === 'out');
  g.checkMissions([{ type: 'gate', gate }], g.flight, g.system);
  assert.equal(g.jumpPending, true, 'crossing the gate completes the objective');

  g.jumpThrough(gate);
  assert.equal(g.run.sector, 1);
  assert.equal(g.system.index, 1);
  assert.equal(g.jumpPending, false);
  assert.ok(g.run.active.length > 0, 'the next objective exists');
  assert.ok(g.run.active.every((m) => m.sector === 1), 'and it belongs to the new sector');
  assert.ok(g.resolveTarget(), 'its target resolves in the new sector');
});

test('a main delivery pays a fare, like any other delivery', () => {
  const g = new Game(SEED);
  g.startRun(SEED);
  // Main objective step 4 is a delivery in sector 0 (the tutorial is done).
  g.run.active = [];
  g.run.mainStep = 4;
  g.queueNextMain();
  const drop = g.run.active.find((m) => m.kind === 'deliver');
  assert.ok(drop, 'a delivery is active');
  assert.ok(drop.reward > 0, 'and it has a fare');
  const before = g.run.earned;
  g.checkMissions([{ type: 'land', body: drop.target }], g.flight, g.system);
  assert.equal(g.run.earned, before + drop.reward, 'landing at the drop pays the fare');
});

test('the best score is kept between sessions', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  try {
    const g = new Game(SEED);
    g.startRun(SEED);
    g.run.earned = 4300;
    g.endRun('test');
    assert.equal(g.best, 4300);
    assert.equal(store.get(STORAGE_KEY), '4300');
    assert.equal(new Game(SEED).best, 4300, 'a new session reads the saved best');
  } finally {
    delete globalThis.localStorage;
  }
});

test('money spent does not reduce the score', () => {
  const g = new Game(SEED);
  g.startRun(SEED);
  g.ship.fuel = 40; // the tank has room, so there is something to buy
  g.run.earned = 1000;
  const money = g.run.money;
  assert.equal(g.buyFuel(10), true);
  assert.ok(g.run.money < money, 'the money went down');
  assert.equal(g.score(), 1000, 'the score is the money earned, not the balance');
});

test('mission rewards grow with the sector, the distance and the risk', () => {
  const base = rewardFor('deliver', 0, 20000, 0.2);
  assert.equal(base % 10, 0, 'rewards are rounded to 10');
  assert.ok(rewardFor('deliver', 1, 20000, 0.2) > base, 'later sectors pay more');
  assert.ok(rewardFor('deliver', 0, 60000, 0.2) > base, 'longer trips pay more');
  assert.ok(rewardFor('deliver', 0, 20000, 0.8) > base, 'riskier sectors pay more');
  assert.ok(rewardFor('slingshot', 0, 20000, 0.2) > base, 'harder kinds pay more');
});
