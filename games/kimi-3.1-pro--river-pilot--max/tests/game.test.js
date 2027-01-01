import test from "node:test";
import assert from "node:assert/strict";
import { Game, UPGRADES } from "../js/game.js";
import { gravityAt, BASE } from "../js/physics.js";
import { flyFirstContract } from "./flight-pilot.js";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
};

function make(seed = 321) {
  const g = new Game();
  g.startNew(true, seed);
  return g;
}

function approach(g, bodyId, normal = 0.8, descent = 2.2) {
  const time = g.time,
    b = g.universe.body(bodyId),
    state = g.bodyState(bodyId, time);
  const r = b.radius + 1.8;
  Object.assign(g.ship, {
    landed: null,
    launchBody: null,
    launchGuard: 0,
    x: state.x + Math.cos(normal) * r,
    y: state.y + Math.sin(normal) * r,
    vx: state.vx - Math.cos(normal) * descent,
    vy: state.vy - Math.sin(normal) * descent,
    angle: normal,
    omega: 0,
    power: 0,
  });
  g.gravity = gravityAt(g.universe, g.ship, time);
}

const idle = { turn: 0, thrust: false, prograde: false, retrograde: false };

test("new run waits safely on a moving surface with an immediate objective", () => {
  const g = make(),
    initial = { ...g.ship };
  assert.equal(g.targetBody.name, "Mote");
  for (let i = 0; i < 7200; i++) g.step(1 / 60, idle);
  assert.equal(g.ship.landed, "s0-p0");
  assert.equal(g.ship.hull, 100);
  assert.equal(g.ship.fuel, 100);
  assert.ok(Math.hypot(g.ship.x - initial.x, g.ship.y - initial.y) > 10);
});

test("physical safe touchdown pays the mission and advances the objective", () => {
  const g = make(),
    target = g.targetId;
  approach(g, target);
  for (let i = 0; i < 90 && g.ship.landed !== target; i++) g.step(1 / 60, idle);
  assert.equal(g.ship.landed, target);
  assert.equal(g.ship.hull, 100);
  assert.equal(g.earned, 95);
  assert.equal(g.money, 205);
  assert.equal(g.landings, 1);
  assert.equal(g.stage, 1);
  assert.notEqual(g.targetId, target);
  assert.equal(g.contracts.length, 3);
});

test("orbit survey takes real simulation time and pays once", () => {
  const g = make();
  g.selectMission(1);
  for (let i = 0; i < 240; i++) {
    const b = g.targetBody,
      p = g.targetState();
    Object.assign(g.ship, {
      landed: null,
      x: p.x + b.radius + 8,
      y: p.y,
      vx: p.vx,
      vy: p.vy + Math.sqrt(b.mu / (b.radius + 8)),
      power: 0,
    });
    g.step(1 / 60, idle);
  }
  assert.equal(g.earned, 150);
  assert.equal(g.money, 260);
  assert.equal(g.landings, 0);
});

test("services spend cash, upgrades have tactile effects, and resale works", () => {
  const g = make();
  g.ship.fuel = 20;
  g.ship.hull = 50;
  g.money = 500;
  const money = g.money;
  g.buyFuel();
  assert.equal(g.ship.fuel, 100);
  assert.equal(g.money, money - g.fuelCost() - 52);
  g.repair();
  assert.equal(g.ship.hull, 100);
  assert.equal(g.earned, 0);
  g.buyUpgrade("engine");
  assert.equal(g.ship.thrust, UPGRADES.engine.values[1]);
  g.buyUpgrade("rcs");
  assert.equal(g.ship.torque, UPGRADES.rcs.values[1]);
  const before = g.money;
  g.sellUpgrade("engine");
  assert.equal(g.ship.thrust, BASE.thrust);
  assert.equal(g.money, before + 108);
  g.buyUpgrade("tank");
  g.ship.fuel = g.maxFuel;
  g.sellUpgrade("tank");
  assert.equal(g.ship.fuel, 100);
  assert.ok(g.openStation());
  assert.equal(g.modal, "station");
});

test("only stocked ports sell upgrades; every surface offers essential services", () => {
  const g = make();
  approach(g, "s0-p0m0");
  for (let i = 0; i < 90 && !g.ship.landed; i++) g.step(1 / 60, idle);
  assert.equal(g.ship.landed, "s0-p0m0");
  assert.equal(g.upgradeAvailable("engine"), false);
  const money = g.money;
  g.ship.fuel = 0;
  g.buyFuel();
  assert.equal(g.ship.fuel, 100);
  assert.ok(g.money < money);
});

test("empty-tank rescue is recoverable and never increases score", () => {
  const g = make();
  approach(g, "s0-p0");
  Object.assign(g.ship, { fuel: 0, hull: 15 });
  g.money = 50;
  g.strandedTime = 5;
  g.earned = 95;
  assert.equal(g.rescue(), true);
  assert.equal(g.ship.landed, "s0-p0");
  assert.equal(g.ship.fuel, 35);
  assert.equal(g.ship.hull, 40);
  assert.equal(g.money, 0);
  assert.equal(g.earned, 95);
  assert.equal(g.time, 45);
  assert.equal(g.openStation(), true);
});

test("fatal contact ends the run and persists the mission-earned best score", () => {
  const g = make();
  g.earned = 95;
  approach(g, "s0-p1", 0.4, 50);
  for (let i = 0; i < 90 && !g.over; i++) g.step(1 / 60, idle);
  assert.equal(g.over, true);
  assert.equal(g.modal, "gameover");
  assert.equal(g.ship.hull, 0);
  assert.equal(Number(store.get("escapeV.best")), 95);
  assert.equal(g.started, false);
});

test("physical binary-control playtest reaches the first contract", () => {
  const g = make(),
    outcome = flyFirstContract(g, 60);
  assert.equal(outcome.success, true, JSON.stringify(outcome));
  assert.equal(g.ship.landed, "s0-p0m0");
  assert.equal(g.earned, 95);
  assert.ok(g.ship.hull > 0);
  assert.ok(outcome.seconds < 40);
});

test("partial refueling never creates free fuel; stocked port information is stable", () => {
  const g = make();
  g.ship.fuel = 10;
  g.money = 5;
  g.buyFuel();
  assert.ok(Math.abs(g.ship.fuel - 17.69) < 0.001);
  assert.equal(g.money, 0);
  const homeStock = g.stockForBody(g.universe.body("s0-p0"));
  assert.equal(homeStock.length, 6);
  assert.deepEqual(homeStock, g.stockForBody(g.universe.body("s0-p0")));
});

test("frame-rate independence and warp preserve physical acceleration", () => {
  function flown(rate, warp = false, seconds = 3) {
    const g = make();
    for (let i = 0; i < rate * seconds; i++)
      g.update(1 / rate, { thrust: true, turn: 0, warp });
    return g;
  }
  const a = flown(30),
    b = flown(240);
  assert.ok(Math.hypot(a.ship.x - b.ship.x, a.ship.y - b.ship.y) < 1e-7);
  assert.ok(Math.hypot(a.ship.vx - b.ship.vx, a.ship.vy - b.ship.vy) < 1e-7);
  const normal = flown(60, false, 1),
    warped = flown(120, true, 1 / 8);
  assert.ok(Math.abs(normal.time - warped.time) < 1e-9);
  assert.equal(normal.ship.thrust, warped.ship.thrust);
  assert.equal(normal.ship.power, warped.ship.power);
  assert.ok(Math.abs(warped.elapsedReal * 8 - normal.elapsedReal) < 1e-9);
  assert.equal(normal.ship.fuel, warped.ship.fuel);
});
