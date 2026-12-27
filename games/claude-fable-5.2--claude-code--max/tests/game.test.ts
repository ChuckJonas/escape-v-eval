/**
 * The rules of the game: how a run begins and ends, money and score, ports
 * and upgrades, towing, missions, hints and what is kept between runs.
 */

import { landingAdvice } from '../src/game/alerts';
import { leavesSphere } from '../src/game/guidance';
import { DEG, angleDiff } from '../src/core/math';
import { BOOSTER_PRICE, FOLD_SHEAR_PER_RAD, FUEL_PRICE, GATE_HALF_ANGLE, SELL_FRACTION, SHAKEDOWN_FUEL, START_MONEY, TOW_CREDIT, TOW_DELAY } from '../src/game/balance';
import { Messages } from '../src/game/messages';
import { currentStep, generateOffers, rewardFor, riskOf, type Mission } from '../src/game/missions';
import { listPlaces } from '../src/game/places';
import { liftFuel } from '../src/game/lift';
import { Run } from '../src/game/run';
import { loadSave, recordScore, storeSave } from '../src/game/save';
import { FIRST_JUMP_STAGE, mainMission } from '../src/game/story';
import { ITEMS, getItem, sellValue } from '../src/game/upgrades';
import { Galaxy, HOME_ID } from '../src/gen/galaxy';
import { Rng } from '../src/core/rng';
import { Ephemeris, type Body } from '../src/sim/system';
import { check, near, note, suite, test } from './harness';
import { advance, bodyNamed, immune, relative, setAboveGround, setOrbit, setState, systemsOutward } from './helpers';
import { flyShakedown } from './flights';
import { Pilot } from './pilot';

/** A run after flight school, with money to spend. */
function richRun(seed = 21, money = 9000): Run {
  const run = new Run(seed, false, false);
  run.money = money;
  return run;
}

/** Set the ship down on `body` (at its port, if it has one) the way a landing does: gently, from just above. */
function touchDown(run: Run, body: Body, angle = body.station ? body.station.angle : 1): void {
  setAboveGround(run.world, body, angle, 1, 0.3);
  advance(run, 5, {}, () => run.ship.landed >= 0 || !!run.ended);
  if (run.ship.landed !== body.index) throw new Error(`could not set the ship down on ${body.name}`);
}

suite('The run');

test('a run starts landed at Meridian Port with fuel, an objective and a target', () => {
  for (const school of [true, false]) {
    const run = new Run(21, false, school);
    const tessa = bodyNamed(run.system, 'Tessa');
    const spec = run.world.spec;
    check(run.ship.landed === tessa.index && run.port()?.station.name === 'Meridian Port', 'not at Meridian Port');
    // Flight school begins on a splash of fuel; a pilot who has passed it gets the full tank.
    check(spec.fuelCap === (school ? SHAKEDOWN_FUEL : 400), `tank of ${spec.fuelCap}`);
    check(run.ship.fuel === spec.fuelCap && run.ship.hull === spec.hullMax, 'tank or hull not full');
    check(run.money === START_MONEY && run.score === 0, `money ${run.money}, score ${run.score}`);
    check(run.missions.length === 1 && run.mainMission.kind === 'main', 'no main objective');
    const o = run.objective();
    check(o.tag === 'MAIN' && o.title.length > 0 && o.text.length > 0, 'the objective has no text');
    check(run.targetMission === run.mainMission.id && run.targetName.length > 0, 'the target does not follow the main objective');
    // A safe place: nothing happens to a ship that just stands there.
    advance(run, 120, { warp: true });
    check(!run.ended && run.ship.landed === tessa.index && run.ship.hull === spec.hullMax, 'the ship did not stay safe on the pad');
    check(run.missions.length === 1, 'the objective went away');
  }
});

test('the first flight cannot be lost: however long the engine is held, the ship comes back, and is filled up', () => {
  for (const hold of [0.9, 1.5, 2.5, 4, 8]) {
    for (const seed of [21, 4]) {
      const run = new Run(seed, false, true);
      const tessa = bodyNamed(run.system, 'Tessa');
      advance(run, 2);
      // Hold the engine, then do nothing at all.
      const top = { height: 0 };
      const alerts = new Set<string>();
      const watch = (): boolean => {
        top.height = Math.max(top.height, relative(run.world, tessa).altitude);
        if (run.alert) alerts.add(run.alert.text);
        return false;
      };
      advance(run, hold, { engine: true }, watch);
      advance(run, 120, {}, () => watch() || run.ship.landed >= 0 || !!run.ended);
      const what = `engine held ${hold} s`;
      check(!run.ended && run.ship.landed === tessa.index, `${what}: ${run.ended ? run.ended.text : 'not back on Tessa'}`);
      // Below the moon's orbit, whatever the pilot does.
      check(top.height < 130, `${what}: climbed to ${top.height.toFixed(0)} m`);
      if (hold >= 1.5) {
        check(run.stage === 1 && run.score === 60, `${what}: stage ${run.stage}`);
        check(run.ship.fuel === 400 && run.ship.hull === 100 && !run.onShakedown, `${what}: fuel ${run.ship.fuel.toFixed(0)}, hull ${run.ship.hull.toFixed(0)} after the shakedown`);
      } else {
        // Too short a hop to count: the objective stands, and the pilot can try again.
        check(run.stage === 0 && run.ship.fuel > 0, `${what}: stage ${run.stage}, fuel ${run.ship.fuel.toFixed(0)}`);
      }
      // The tanker is not offered for this, and an empty tank is explained.
      if (hold >= 4) check(alerts.has('TANK EMPTY: THE CHUTE BRINGS HER DOWN'), `${what}: alerts ${[...alerts].join(' | ')}`);
      check(![...alerts].some((a) => a.includes('TULLY') || (hold >= 4 && a.includes('BRAKE'))), `${what}: alerts ${[...alerts].join(' | ')}`);
    }
  }
  const run = new Run(21, false, true);
  check(run.towBlock() !== null, 'the tanker can be called on the shakedown');
});

test('the pilot is told when the first climb is enough, and how to stay when a burn was held too long', () => {
  // First flight: the moment to let go is said out loud.
  // The first climb: told as soon as letting go would still carry the ship high enough, and with fuel left to land on.
  const first = new Run(21, false, true);
  const told = (): boolean => first.alert?.text === 'HIGH ENOUGH: LET GO OF SPACE';
  advance(first, 2);
  check(advance(first, 30, { engine: true }, told), `never told to let go: ${first.alert?.text}`);
  check(first.mainMission.step === 0, 'told only after the height was reached');
  // A pilot who lets go 0.4 s later has passed the height, and has fuel for the landing burn.
  advance(first, 0.4, { engine: true });
  check(told(), `alert while the engine is still held: ${first.alert?.text}`);
  advance(first, 0.3);
  check(!told(), 'the alert stays after the engine is released');
  advance(first, 10, {}, () => first.mainMission.step > 0);
  check(first.mainMission.step > 0, 'letting go when told did not reach the height');
  check(first.ship.fuel > 15, `only ${first.ship.fuel.toFixed(0)} fuel left for the landing`);
  note(`let go 0.4 s after the cue: ${first.ship.fuel.toFixed(0)} of ${SHAKEDOWN_FUEL} fuel left`);

  // Later, with a full tank: a climb held far too long leaves Tessa. The alert says how to stay, and it works.
  const run = new Run(21, false, false);
  const tessa = bodyNamed(run.system, 'Tessa');
  advance(run, 60);
  advance(run, 3.6, { engine: true });
  advance(run, 0.2);
  check(run.alert?.text === 'THIS PATH LEAVES TESSA: HOLD ↓ AND BURN TO STAY', `alert: ${run.alert?.text}`);
  // Do as it says, a second late: hold retrograde, burn until the alert goes away.
  advance(run, 1);
  advance(run, 1.5, { retrograde: true });
  advance(run, 12, { retrograde: true, engine: true }, () => !run.alert || !run.alert.text.startsWith('THIS PATH LEAVES'));
  advance(run, 0.2);
  check(!run.alert || !run.alert.text.startsWith('THIS PATH LEAVES'), 'the alert did not go away');
  const o = run.guidance.orbit;
  check(o.status !== 'escape' && run.world.tele.sphere === tessa.index, `after the burn: ${o.status}`);
  check(!leavesSphere(run.guidance.traj, run.system, tessa.index), 'the path still leaves Tessa');
  // With another target the same path is no mistake, and nothing is said.
  const away = new Run(21, false, false);
  away.setTarget({ kind: 'gate', route: 0 }, 'gate');
  advance(away, 60);
  advance(away, 3.6, { engine: true });
  advance(away, 0.2);
  check(!away.alert || !away.alert.text.startsWith('THIS PATH LEAVES TESSA'), `alert with a gate as the target: ${away.alert?.text}`);
});

test('the landing verdict says what would make it better: less speed, or the nose up', () => {
  const info = (verdict: 'safe' | 'risky' | 'fatal', upright: 'safe' | 'risky' | 'fatal') => ({ body: 0, vertSpeed: 0, horizSpeed: 0, tilt: 0, verdict, upright });
  check(landingAdvice(info('safe', 'safe'), 8) === 'LANDING: SAFE', 'safe');
  check(landingAdvice(info('risky', 'safe'), 8) === 'LANDING: ROUGH. TURN NOSE UP', 'slow but tilted');
  check(landingAdvice(info('fatal', 'safe'), 8) === 'LANDING: CRASH. TURN NOSE UP', 'slow but on its side');
  check(landingAdvice(info('risky', 'risky'), 8) === 'LANDING: ROUGH. SLOW BELOW 8 m/s, NOSE UP', 'a little fast');
  check(landingAdvice(info('fatal', 'risky'), 8) === 'LANDING: CRASH. BRAKE, NOSE UP', 'fast and tilted');
  check(landingAdvice(info('fatal', 'fatal'), 8) === 'LANDING: CRASH. BRAKE', 'far too fast');
  // In flight: falling slowly on its side under the chute, the ship is told to turn, not to brake.
  const run = new Run(21, false, false);
  const tessa = bodyNamed(run.system, 'Tessa');
  setAboveGround(run.world, tessa, 1.2, 3, 1.5, 1.5);
  advance(run, 0.2);
  const landing = run.guidance.landing;
  check(!!landing && landing.verdict !== 'safe' && landing.upright === 'safe', `verdict ${landing?.verdict}, upright ${landing?.upright}`);
});

test('the first objective is flown, pays, and is followed by the next', () => {
  const run = new Run(21, false, true);
  const first = run.mainMission.title;
  check(flyShakedown(new Pilot(run)), 'the shakedown flight failed');
  check(run.stage === 1 && run.stats.missions === 1, `stage ${run.stage}`);
  check(run.score === 60 && run.money === START_MONEY + 60, `score ${run.score}, money ${run.money}`);
  check(run.mainMission.title !== first && run.targetMission === run.mainMission.id, 'no next objective');
  check(run.target.kind === 'site', 'the target did not move on to the next objective');
});

test('the score is all the money missions paid, spent or not, and nothing else', () => {
  const run = new Run(21, false, true);
  flyShakedown(new Pilot(run));
  const score = run.score;
  check(score > 0, 'set-up: a paid mission');
  // Spending does not lower it.
  run.ship.fuel = 150;
  const bought = run.refuel(1000);
  check(bought > 0 && run.money < START_MONEY + score, 'no fuel was bought');
  check(run.score === score, 'buying fuel changed the score');
  // Money that does not come from missions does not raise it.
  run.money += 5000;
  check(run.buyItem('tank2') === null, 'could not buy a tank');
  run.sellItem('tank2');
  check(run.score === score, 'trading parts changed the score');
});

test('when the ship is lost the run ends, and the score stands', () => {
  const run = new Run(21, false, true);
  flyShakedown(new Pilot(run));
  const score = run.score;
  const pip = bodyNamed(run.system, 'Pip');
  setAboveGround(run.world, pip, 1, 40, 5);
  advance(run, 5, {}, () => !!run.ended);
  check(!!run.ended && run.ended.title === 'ESCAPE-V is lost' && run.ended.text.includes('Pip'), `end: ${run.ended?.title} ${run.ended?.text}`);
  check(run.ship.hull === 0 && run.port() === null, 'the wreck still works');
  advance(run, 5, { engine: true });
  check(run.score === score && run.ship.power === 0, 'the run went on after its end');

  const other = new Run(22, false, false);
  other.abandonRun();
  check(!!other.ended && other.ended.title === 'Run abandoned', 'abandoning does not end the run');
});

// ---------------------------------------------------------------------------

suite('Ports and upgrades');

test('fuel and repairs cost money, and stop where the money or the tank ends', () => {
  const run = new Run(21, false, false);
  run.ship.fuel = 100;
  run.ship.hull = 60;
  run.money = 30;
  const fuel = run.refuel(1000);
  near(fuel, 30 / FUEL_PRICE, 1e-9, 'fuel bought for 30 credits');
  check(run.money === 0 && run.ship.fuel === 100 + fuel, `money ${run.money}, fuel ${run.ship.fuel}`);
  check(run.refuel(10) === 0 && run.repair(10) === 0, 'bought something without money');
  run.money = 10000;
  run.refuel(1000);
  run.repair(1000);
  check(run.ship.fuel === run.world.spec.fuelCap && run.ship.hull === run.world.spec.hullMax, 'not filled up');
  check(run.refuel(10) === 0, 'a full tank took more fuel');
});

test('a port without a shipyard sells no parts, and a yard only what its tier stocks', () => {
  const run = richRun();
  // Meridian Port: a yard of the lowest tier.
  check(run.buyItem('tank2') === null, 'Meridian does not sell saddle tanks');
  check(getItem('mule').tier > run.port()!.station.tier, 'set-up');
  check(run.buyItem('mule') !== null, 'Meridian sells an engine above its tier');
  // Pip Depot: fuel only.
  touchDown(run, bodyNamed(run.system, 'Pip'));
  check(run.port()!.station.name === 'Pip Depot' && !run.port()!.station.shipyard, 'set-up');
  check(run.buyItem('gear2') !== null, 'a depot without a yard fitted new legs');
  check(run.repair(10) === 0, 'a depot without a workshop repaired the hull');
  // ...but any port buys parts.
  const money = run.money;
  run.sellItem('tank2');
  check(run.money === money + sellValue('tank2') && run.loadout.tank === 'tank1', 'the depot did not buy the tanks back');
});

test('an upgrade sells for 60% of its price; stock parts are worth nothing', () => {
  const run = richRun();
  const money = run.money;
  check(run.buyItem('whipple') === null, 'could not buy plating');
  check(run.money === money - getItem('whipple').price, 'wrong price');
  run.sellItem('whipple');
  near(run.money, money - getItem('whipple').price * (1 - SELL_FRACTION), 0.5, 'money after selling it again');
  for (const it of ITEMS) near(sellValue(it.id), it.price * SELL_FRACTION, 0.5, `sale value of ${it.name}`);
  // The stock engine cannot be sold, the stock chute can.
  const before = run.money;
  run.sellItem('kestrel');
  check(run.money === before && run.loadout.engine === 'kestrel', 'the stock engine was sold');
  run.sellItem('chute');
  check(run.money === before + sellValue('chute') && !run.world.spec.chute, 'the chute was not sold');
  // A better part trades the old one in.
  check(run.buyItem('tank2') === null, 'could not buy tanks');
  const mid = run.money;
  touchDown(run, bodyNamed(run.system, 'Sable'));
  check(run.buyItem('tank3') === null, 'could not buy bigger tanks');
  check(run.money === mid - getItem('tank3').price + sellValue('tank2'), 'no trade-in');
});

test('modules compete for the bays', () => {
  const run = richRun();
  touchDown(run, bodyNamed(run.system, 'Sable'));
  check(run.loadout.modules.join() === 'chute' && run.fittings.bays === 2, 'set-up: the stock ship carries a chute in one of two bays');
  check(run.buyItem('orbiter') === null, 'could not fit an orbit computer');
  check(run.buyItem('heat') === 'No free bay', 'a third module fitted into two bays');
  run.sellItem('chute');
  check(run.buyItem('heat') === null, 'could not fit a heat shield into the freed bay');
  check(run.buyItem('bay3') === null && run.buyItem('rack') === null, 'could not add a bay and fill it');
  check(run.fittings.cargo === 4, 'the cargo rack does not add room for contracts');
  // A bay can only be sold when it is empty.
  const money = run.money;
  run.sellItem('bay3');
  check(run.money === money && run.loadout.bay === 'bay3', 'sold a bay that was in use');
});

test('upgrades change the ship', () => {
  const run = richRun(21, 30000);
  touchDown(run, bodyNamed(run.system, 'Sable'));
  const spec = (): Run['world']['spec'] => run.world.spec;
  check(spec().thrust === 30 && spec().fuelCap === 400 && spec().hullMax === 100 && spec().gearSafe === 8, 'set-up: the stock ship');
  check(run.buyItem('mule') === null && spec().thrust === 55 && spec().efficiency < 1, 'the Mule is not a strong, thirsty engine');
  check(run.buyItem('lantern') === null && spec().thrust < 30 && spec().efficiency > 1.5, 'the Lantern is not a weak, frugal engine');
  check(run.buyItem('tank3') === null && spec().fuelCap === 900, 'tanks');
  check(run.refuel(2000) > 400 && run.ship.fuel === 900, 'the bigger tank does not take more fuel');
  check(run.buyItem('hull2') === null && spec().hullMax === 150, 'hull');
  check(run.repair(100) === 50 && run.ship.hull === 150, 'the bigger hull cannot be filled up');
  check(run.buyItem('gear2') === null && spec().gearSafe === 11 && spec().gearCrash === 26, 'legs');
  const turn = spec().rcsAccel;
  check(run.buyItem('rcs2') === null && spec().rcsAccel > turn * 1.5, 'thrusters');
  run.sellItem('chute');
  check(run.buyItem('rad') === null && run.world.hazards.tolerance.radiation < 0.5, 'radiation vault');
  check(run.buyItem('whipple') === null && run.world.hazards.tolerance.debris < 0.5, 'plating');
  // Selling takes it away again.
  run.sellItem('tank3');
  check(spec().fuelCap === 400 && run.ship.fuel === 400, 'the tank still holds what the sold tanks held');
});

/** A run whose ship has been refitted at Sable Yard with `engine` ('' for the stock engine) and filled up. */
function fitted(engine: string): Run {
  const run = richRun();
  immune(run.world);
  if (engine) {
    touchDown(run, bodyNamed(run.system, 'Sable'));
    if (run.buyItem(engine) !== null) throw new Error(`could not fit ${engine}`);
    run.refuel(2000);
  }
  return run;
}

/**
 * Stand the ship on `body` and hold the engine until it is fast enough to
 * coast away for good and above the air.  Returns the fuel that took, or
 * null when the ship never got away.
 */
function climbOut(run: Run, body: Body): number | null {
  run.world.land(body.index, 2);
  advance(run, 0.05);
  const fuel = run.ship.fuel;
  const air = body.atmosphere ? body.atmosphere.height : 0;
  const away = (): boolean => {
    if (run.ship.landed >= 0) return false;
    const rel = relative(run.world, body);
    return 0.5 * rel.speed * rel.speed >= body.gm / rel.dist && rel.dist - body.radius >= air;
  };
  advance(run, 40, { engine: true }, () => away() || run.ship.fuel <= 0 || !!run.ended);
  return away() ? fuel - run.ship.fuel : null;
}

test('the lift-off cost the map quotes is what the tank shows after the climb', () => {
  const lines: string[] = [];
  const cases: Array<[string, string]> = [
    ['Tessa', ''],
    ['Pip', ''],
    ['Cinder', ''],
    ['Halcyon', ''],
    ['Tessa', 'mule'],
    ['Brask', 'mule'],
    ['Tessa', 'lantern'],
  ];
  for (const [name, engine] of cases) {
    const run = fitted(engine);
    const body = bodyNamed(run.system, name);
    const quoted = liftFuel(body, run.world.spec);
    const used = climbOut(run, body);
    check(used !== null, `${name} with ${engine || 'the stock engine'}: the ship did not get away`);
    lines.push(`${name}${engine ? ' (' + engine + ')' : ''} ${quoted.toFixed(0)}/${used!.toFixed(0)}`);
    near(used!, quoted, 3 + 0.04 * quoted, `fuel to leave ${name} with ${engine || 'the stock engine'}`);
  }
  note(`quoted/used: ${lines.join(', ')}`);
});

test('a stronger engine opens the heavy worlds: Brask holds the stock ship down, and lets the Mule go', () => {
  const stock = fitted('');
  const brask = bodyNamed(stock.system, 'Brask');
  check(stock.liftCaution(brask) === 'too heavy: your engine cannot lift off there', `caution: ${stock.liftCaution(brask)}`);
  stock.sellItem('chute');
  check(stock.liftCaution(brask) === 'too heavy: your engine cannot land or lift off there', `caution without a chute: ${stock.liftCaution(brask)}`);
  check(climbOut(stock, brask) === null && stock.ship.landed === brask.index, 'the stock engine lifted the ship off Brask');
  check(stock.ship.fuel < stock.world.spec.fuelCap, 'the engine did not even run');
  check(stock.heldDown() && stock.towBlock() === null, 'held down, and the tanker does not come');

  const mule = fitted('mule');
  const caution = mule.liftCaution(brask);
  check(caution.startsWith('heavy: lift-off costs about'), `caution with the Mule: ${caution}`);
  const used = climbOut(mule, bodyNamed(mule.system, 'Brask'));
  check(used !== null && used < mule.world.spec.fuelCap * 0.6, `the Mule used ${used} fuel to leave Brask`);
  check(!mule.heldDown(), 'the Mule is held down');
  // The light engine pays for its thrift: more worlds are closed to it.
  check(fitted('lantern').liftCaution(brask).startsWith('too heavy'), 'the Lantern can leave Brask');
});

test('held down on a heavy world, the pilot is told what gets the ship off', () => {
  for (const touch of [false, true]) {
    const run = new Run(9, touch, false);
    run.messages.skipAll();
    const brask = bodyNamed(run.system, 'Brask');
    touchDown(run, brask);
    run.messages.skipAll();
    advance(run, 1);
    check(run.cue === `TOO HEAVY FOR THE ENGINE: ${touch ? 'TAP CALL TULLY' : 'PRESS C TO CALL TULLY'}`, `cue: ${run.cue}`);
    advance(run, 8);
    run.callTow();
    advance(run, 1);
    check(run.cue === 'TOO HEAVY FOR THE ENGINE: TULLY BRINGS A BOOSTER', `cue while the tanker is on its way: ${run.cue}`);
    advance(run, TOW_DELAY + 4);
    check(run.cue === `TOO HEAVY FOR THE ENGINE: ${touch ? 'TAP BOOSTER' : 'PRESS B'} FOR THE BOOSTER`, `cue with a booster aboard: ${run.cue}`);
    run.fireBooster();
    advance(run, 0.1);
    check(run.cue === `BOOSTER LIT: HOLD ${touch ? 'ENGINE' : 'SPACE'}`, `cue with the booster lit: ${run.cue}`);
    // Hold the engine until the game says it is enough: the ship is then on its way out.
    advance(run, 6, { engine: true }, () => run.cue !== null && run.cue.startsWith('FAST ENOUGH'));
    check(run.cue === 'FAST ENOUGH TO LEAVE BRASK: LET GO', `cue in the climb: ${run.cue}`);
    check(run.guidance.orbit.status === 'escape', 'not on the way out');
  }
});

test('a heat shield lets the hull take a pass close to the star', () => {
  const pass = (shield: boolean): number => {
    const run = richRun();
    touchDown(run, bodyNamed(run.system, 'Sable'));
    if (shield && run.buyItem('heat') !== null) throw new Error('could not fit a heat shield');
    const star = bodyNamed(run.system, 'Hearth');
    setOrbit(run.world, star, star.heatRadius * 0.8, 2);
    advance(run, 8);
    return run.world.spec.hullMax - run.ship.hull;
  };
  const bare = pass(false);
  const shielded = pass(true);
  check(bare > 10, `the bare hull lost only ${bare.toFixed(1)}`);
  check(shielded === 0, `the shielded hull lost ${shielded.toFixed(1)}`);
});

test('better legs make a harder touchdown safe', () => {
  const land = (legs: boolean): number => {
    const run = richRun();
    if (legs && run.buyItem('gear2') !== null) throw new Error('could not fit legs');
    setAboveGround(run.world, bodyNamed(run.system, 'Pip'), 1, 10, 0.2);
    advance(run, 3, {}, () => run.ship.landed >= 0);
    return run.ship.hull;
  };
  check(land(false) < 100, 'stock legs took 10 m/s without damage');
  check(land(true) === 100, 'long-stroke legs were damaged at 10 m/s');
});

// ---------------------------------------------------------------------------

suite('Out of fuel');

test('an empty tank does not end the run: Tully tows, on credit if need be', () => {
  const run = new Run(9, false, false);
  const tessa = bodyNamed(run.system, 'Tessa');
  setOrbit(run.world, tessa, 190, 1);
  check(run.towBlock() !== null, 'the tanker comes out for a full tank');
  run.ship.fuel = 2;
  advance(run, 1, { engine: true });
  check(run.ship.fuel === 0 && run.ship.power === 0, 'the engine runs on an empty tank');
  advance(run, 5);
  check(!run.ended, 'the run ended with the fuel');
  check(run.alert !== null && run.alert.text.includes('NO FUEL'), `no alert about the empty tank: ${run.alert?.text}`);
  check(run.towBlock() === null, `the tanker cannot be called: ${run.towBlock()}`);

  const fee = run.towFee();
  run.money = 50;
  run.callTow();
  check(run.money === 50 - fee && run.money < 0, 'the fee was not charged to the tab');
  check(run.tow.phase === 'inbound', 'no tanker on the way');
  advance(run, TOW_DELAY + 4);
  check(run.tow.phase === 'none' && run.ship.fuel >= 150, `fuel after the tow: ${run.ship.fuel.toFixed(0)}`);
  check(run.score === 0, 'towing changed the score');

  // Every call costs more, and the credit has an end.
  run.ship.fuel = 0;
  check(run.towFee() > fee, 'the second call is not dearer');
  run.money = -TOW_CREDIT + 10;
  check(run.towBlock() !== null && run.towBlock()!.includes('credit'), 'credit without end');
});

test('on a world too heavy to leave, the tanker brings a booster, and the booster gets the ship off', () => {
  const run = new Run(9, false, false);
  const brask = bodyNamed(run.system, 'Brask');
  touchDown(run, brask);
  check(run.liftCaution(brask).startsWith('too heavy'), 'no warning about Brask');
  // Stranded with a full tank: the tanker still comes, and charges for two boosters.
  check(run.ship.fuel > 0.9 * run.world.spec.fuelCap && run.towBlock() === null, `the tanker does not come: ${run.towBlock()}`);
  const fee = run.towFee();
  run.ship.fuel = 0;
  check(fee >= 2 * BOOSTER_PRICE, `fee ${fee}`);
  run.callTow();
  advance(run, TOW_DELAY + 4);
  check(run.boosters === 1, `${run.boosters} boosters after the tow`);
  const fuel = run.ship.fuel;
  check(fuel >= 150, `fuel after the tow: ${fuel.toFixed(0)}`);

  run.fireBooster();
  check(run.boosters === 0 && run.boostLeft > 0 && run.world.spec.boost > 0, 'the booster did not light');
  advance(run, 6.5, { engine: true });
  check(run.boostLeft === 0 && run.world.spec.boost === 0, 'the booster did not burn out');
  // The booster burns its own propellant: the tank drained no faster than the engine alone drains it.
  check(fuel - run.ship.fuel <= 6.5 * run.world.spec.thrust + 1e-6, `the booster drained the tank: ${(fuel - run.ship.fuel).toFixed(0)} units in 6.5 s`);
  advance(run, 0.1);
  check(run.guidance.orbit.status === 'escape', `after the booster burn the ship is ${run.guidance.orbit.status}`);
});

// ---------------------------------------------------------------------------

suite('Missions');

/** Contract boards of many ports, near home and far out. */
function boards(): Array<{ depth: number; offers: Mission[] }> {
  const out: Array<{ depth: number; offers: Mission[] }> = [];
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const galaxy = new Galaxy(seed);
    for (const system of systemsOutward(seed, 9)) {
      const sys = galaxy.system(system.id);
      const eph = new Ephemeris(sys).all(50);
      let id = 1;
      for (const b of sys.bodies) {
        if (!b.station) continue;
        const offers = generateOffers({ galaxy, system: sys, origin: b.index, eph, clock: 50, rng: new Rng(seed * 1000 + b.index), nextId: () => id++ });
        out.push({ depth: sys.depth, offers });
      }
    }
  }
  return out;
}

test('every contract says where it goes, how far that is and what waits there, with a place on the map', () => {
  let count = 0;
  const kinds = new Set<string>();
  for (const { offers } of boards()) {
    check(offers.length >= 3, `a board with ${offers.length} contracts`);
    for (const m of offers) {
      count++;
      kinds.add(m.kind);
      check(m.title.length > 0 && m.brief.length > 0, 'a contract without a text');
      check(m.distance.length > 0 && m.destination.length > 0, `${m.title}: no distance or destination`);
      check(m.reward > 0 && m.steps.length >= 1, `${m.title}: no reward or no steps`);
      check(m.mapSystem.length > 0 && m.mapBody >= 0, `${m.title}: no place on the map`);
      check(m.steps[0]!.body === m.mapBody, `${m.title}: the map points somewhere else`);
    }
  }
  check(kinds.size >= 5, `only these kinds of contract: ${[...kinds].join(', ')}`);
  note(`${count} contracts of kinds ${[...kinds].join(', ')}`);
});

test('rewards grow with distance, with risk and with the distance from home', () => {
  check(rewardFor(70, 8, 0, 1, 0) > rewardFor(70, 2, 0, 1, 0), 'a longer trip does not pay more');
  check(rewardFor(70, 4, 1, 1, 0) > rewardFor(70, 4, 0, 1, 0), 'a jump does not pay more');
  check(rewardFor(70, 4, 0, 1.5, 0) > rewardFor(70, 4, 0, 1, 0), 'a risk does not pay more');
  check(rewardFor(70, 4, 0, 1, 5) > rewardFor(70, 4, 0, 1, 1), 'a job far from home does not pay more');

  const home = new Galaxy(1).system(HOME_ID);
  const ember = riskOf(home, bodyNamed(home, 'Ember').index, true);
  const wick = riskOf(home, bodyNamed(home, 'Wick').index, true);
  check(ember.tags.includes('radiation') && ember.factor > wick.factor, 'a moon inside the radiation belt is not riskier than one outside');
  const cinder = riskOf(home, bodyNamed(home, 'Cinder').index, true);
  check(cinder.tags.includes('heat') && cinder.factor > 1.3, 'the hot planet is not risky');

  const mean = (lo: number, hi: number): number => {
    const all = boards().filter((b) => b.depth >= lo && b.depth <= hi).flatMap((b) => b.offers.map((m) => m.reward));
    return all.reduce((a, b) => a + b, 0) / all.length;
  };
  const near0 = mean(0, 1);
  const mid = mean(3, 5);
  const far = mean(7, 9);
  note(`mean reward ${near0.toFixed(0)} within one jump, ${mid.toFixed(0)} at 3 to 5 jumps, ${far.toFixed(0)} at 7 to 9`);
  check(mid > near0 * 1.5 && far > mid * 1.3, 'rewards do not grow outward');
});

test('accepting a contract makes it the target; landing there pays it, and the main objective is the target again', () => {
  const run = new Run(4, false, false);
  const offers = run.offers();
  check(offers.length >= 3, `only ${offers.length} contracts at Meridian Port`);
  const job = offers.find((m) => m.kind === 'delivery' && m.mapSystem === run.system.id);
  check(!!job, 'set-up: no delivery inside the system on this board');
  check(run.accept(job!.id) === null, 'could not accept');
  check(run.targetMission === job!.id && run.target.kind === 'body' && run.target.body === job!.mapBody, 'the target did not follow the contract');
  check(!run.offers().includes(job!), 'the contract is still on the board');
  check(run.objective().title === job!.title, 'the objective line does not show the contract');

  // Whatever else is to be done on that world is paid as well.
  const body = run.system.bodies[job!.mapBody]!;
  const due = run.missions.filter((m) => currentStep(m).kind === 'land' && currentStep(m).body === body.index && m.steps.length === m.step + 1);
  const pay = due.reduce((sum, m) => sum + m.reward, 0);
  const money = run.money;
  touchDown(run, body);
  check(run.money === money + pay && run.score === pay, `paid ${run.money - money}, expected ${pay}`);
  check(!run.missions.includes(job!), 'the contract is still open');
  check(run.targetMission === run.mainMission.id, 'the target did not return to the main objective');
});

test('the ship carries two contracts at a time; the main objective cannot be dropped', () => {
  const run = new Run(4, false, false);
  const offers = [...run.offers()];
  check(run.accept(offers[0]!.id) === null && run.accept(offers[1]!.id) === null, 'could not accept two contracts');
  const third = run.accept(offers[2]!.id);
  check(third !== null && third.includes('cargo rack'), `a third contract: ${third}`);
  check(run.contracts === 2, `${run.contracts} contracts carried`);

  // The next-target control steps through all three missions and round again.
  const seen: number[] = [];
  for (let i = 0; i < 3; i++) {
    run.nextMissionTarget();
    seen.push(run.targetMission);
  }
  check(new Set(seen).size === 3, `stepping through the targets visited missions ${seen.join(', ')}`);
  run.nextMissionTarget();
  check(run.targetMission === seen[0], 'stepping on does not wrap around');

  const main = run.mainMission.id;
  run.abandon(main);
  check(run.mainMission.id === main, 'the main objective was dropped');
  run.abandon(offers[0]!.id);
  check(run.contracts === 1, 'a contract could not be dropped');
});

test('a contract with a time limit fails when the time is up', () => {
  for (let seed = 1; seed < 80; seed++) {
    const run = new Run(seed, false, false);
    const job = run.offers().find((m) => m.steps[0]!.deadline !== null);
    if (!job) continue;
    check(run.accept(job.id) === null, 'could not accept');
    const left = run.objective().timeLeft;
    check(left !== null && left > 60, `time left: ${left}`);
    const money = run.money;
    advance(run, 400, { warp: true }, () => !run.missions.includes(job));
    check(!run.missions.includes(job), 'the contract is still open after its time');
    check(run.money === money && run.score === 0, 'a failed contract paid');
    check(run.targetMission === run.mainMission.id, 'the target did not return to the main objective');
    return;
  }
  throw new Error('no timed contract on any board');
});

test('there is always a next main objective, and it pays more the further it leads', () => {
  const home = new Galaxy(1).system(HOME_ID);
  let lastChart = 0;
  let lastWreck = 0;
  for (let stage = 0; stage < 60; stage++) {
    const m = mainMission(stage, home).mission;
    check(m.kind === 'main' && m.steps.length > 0 && m.reward > 0, `stage ${stage} is empty`);
    check(m.steps.every((s) => s.text.length > 0), `stage ${stage} has a step without a text`);
    if (stage < 4) {
      // Flight school and the home system: every step pays more than the one before.
      check(m.reward > lastChart, `stage ${stage} pays less than the one before`);
      lastChart = m.reward;
    } else if (m.title.startsWith('Find ')) {
      // Finding a wreck pays more than charting a lane that far out.
      check(m.reward > lastWreck && m.reward > lastChart, `stage ${stage}: a wreck that pays ${m.reward}`);
      lastWreck = m.reward;
    } else {
      check(m.reward > lastChart, `stage ${stage}: a lane that pays ${m.reward} after one that paid ${lastChart}`);
      lastChart = m.reward;
    }
  }
});

test('the targets menu lists every place with its distance and what it offers', () => {
  const run = new Run(4, false, false);
  const places = listPlaces(run);
  const of = (group: string): typeof places => places.filter((p) => p.group === group);
  check(places[0]!.group === 'mission' && places[0]!.current, 'the mission target is not first, or not marked');
  check(of('port').length === 4 && of('gate').length === 3 && of('body').length === run.system.bodies.length, 'places are missing');
  check(places.every((p) => p.name.length > 0 && p.detail.length > 0 && p.distance >= 0), 'a place without name, detail or distance');
  const meridian = of('port').find((p) => p.name === 'Meridian Port')!;
  check(meridian.detail.includes('fuel') && meridian.detail.includes('repairs') && meridian.detail.includes('shipyard'), `Meridian Port: ${meridian.detail}`);
  check(meridian.distance < 5, 'the port the ship stands at is far away');
  const depot = of('port').find((p) => p.name === 'Pip Depot')!;
  check(depot.detail.includes('fuel') && !depot.detail.includes('shipyard'), `Pip Depot: ${depot.detail}`);
  check(of('body').find((p) => p.name === 'Brask')!.caution.startsWith('too heavy'), 'no warning on Brask');
  check(of('body').find((p) => p.name === 'Goliath')!.caution === 'no surface', 'no warning on the gas giant');
  check(of('body').every((p) => p.detail.includes('gravity')), 'a body without its gravity');
  check(of('gate').every((p) => p.detail.includes('jump')), 'a gate without its distance from home');
  // Picking a place makes it the target.
  run.setTarget(depot.target, depot.name);
  check(listPlaces(run).find((p) => p.name === 'Pip Depot' && p.group === 'port')!.current, 'the picked place is not marked');
  check(run.targetMission === -1 && run.targetName === 'Pip Depot', 'the picked place is not the target');
});

// ---------------------------------------------------------------------------

suite('Jumps');

/** A run that has done everything at home: at Sable Yard, with the first jump as its objective. */
function readyToJump(seed: number): Run {
  const run = new Run(seed, false, false);
  for (const name of ['Pip', 'Sable']) touchDown(run, bodyNamed(run.system, name));
  if (run.stage !== FIRST_JUMP_STAGE) throw new Error(`stage ${run.stage} at Sable Yard`);
  run.refuel(1000);
  return run;
}

/** Leave through gate `route` the short way: from just inside the fold limit, well above escape speed. */
function jumpThrough(run: Run, route: number): void {
  jumpAt(run, run.system.routes[route]!.bearing);
}

/** Cross the fold limit at `bearing`, well above escape speed, and wait for the far side (or the end of the run). */
function jumpAt(run: Run, bearing: number, watch: () => void = () => {}): void {
  const from = run.system;
  const r = from.foldRadius - 5;
  const gm = from.stars.reduce((sum, s) => sum + from.bodies[s]!.gm, 0);
  const v = 1.5 * Math.sqrt((2 * gm) / r);
  setState(run.world, null, r * Math.cos(bearing), r * Math.sin(bearing), v * Math.cos(bearing), v * Math.sin(bearing));
  const arrived = (): boolean => {
    watch();
    return !!run.ended || (run.system !== from && !run.fold);
  };
  if (!advance(run, 30, {}, arrived)) throw new Error('the jump did not happen');
}

test('the gate the ship flies through decides where the fold leads; outside every gate the hull pays', () => {
  const home = readyToJump(21).system;
  const routes = home.routes;
  for (let k = 0; k < routes.length; k++) {
    // Whatever gate is targeted: the first one, by the objective.
    const run = readyToJump(21);
    check(run.target.kind === 'gate' && run.target.route === 0, 'set-up: the first gate is not the target');
    const hull = run.ship.hull;
    jumpAt(run, routes[k]!.bearing + 0.4 * (k % 2 === 0 ? 1 : -1));
    check(run.system.id === routes[k]!.to, `through gate ${k}: arrived in ${run.system.id}, the gate leads to ${routes[k]!.to}`);
    check(run.ship.hull === hull, `through gate ${k}: the hull lost ${(hull - run.ship.hull).toFixed(1)}`);
  }
  // Between two gates, outside both arcs: the fold still leads to the targeted gate, and tears at the hull.
  const between = routes[0]!.bearing + angleDiff(routes[0]!.bearing, routes[1]!.bearing) / 2;
  const off = Math.abs(angleDiff(routes[1]!.bearing, between)) - GATE_HALF_ANGLE;
  check(off > 0.1, `set-up: the gates of the home system leave no gap (${off.toFixed(2)} rad)`);
  const run = readyToJump(21);
  run.setTarget({ kind: 'gate', route: 1 }, 'gate');
  const hull = run.ship.hull;
  let told = false;
  jumpAt(run, between, () => (told ||= run.messages.notices.some((n) => n.kind === 'warn' && n.text.includes('off the gate'))));
  check(run.system.id === routes[1]!.to, `between the gates: arrived in ${run.system.id}`);
  near(hull - run.ship.hull, off * FOLD_SHEAR_PER_RAD, 0.01, 'hull lost to the shear');
  check(told, 'nothing said about the shear');
  note(`${routes.length} gates; ${(off / DEG).toFixed(0)}° off the gate costs ${(hull - run.ship.hull).toFixed(1)} hull`);
});

test('a jump sets the ship on a lane to a port: the objective points there, the pilot is told, and coasting leads there', () => {
  let lanes = 0;
  const lines: string[] = [];
  for (const [seed, route] of [[21, 0], [21, 1], [4, 1], [13, 0]] as const) {
    const run = readyToJump(seed);
    run.messages.skipAll();
    jumpThrough(run, route);
    const lane = run.lane;
    const what = `${run.system.name} (seed ${seed})`;
    check(run.system.depth === 1 && run.stats.jumps === 1, `${what}: ${run.system.depth} jumps from home`);
    check(run.mainMission.step === 1 && currentStep(run.mainMission).kind === 'port', `${what}: the objective is not a port`);
    if (!lane) {
      // No lane here: the nearest port is the target, and the hint says there is no lane.
      check(run.target.kind === 'body' && !!run.system.bodies[run.target.body]!.station, `${what}: the target is not a port`);
      continue;
    }
    lanes++;
    const port = run.system.bodies[lane.port]!;
    const world = run.system.bodies[lane.world]!;
    check(run.target.kind === 'body' && run.target.body === port.index && run.targetName === port.station!.name, `${what}: the target is ${run.targetName}, the lane leads to ${port.station!.name}`);
    check(
      run.messages.notices.some((n) => n.text.includes(`The lane leads to ${port.station!.name}`) && n.text.includes(`we pass ${world.name} in`)),
      `${what}: nothing said about the lane`,
    );
    advance(run, 12, {}, () => run.messages.current?.kind === 'hint' && run.messages.current.text.includes('lanes'));
    check(!!run.messages.current?.text.includes(`this path passes ${world.name} by itself`), `${what}: hint: ${run.messages.current?.text}`);

    // Hands off, under time warp: at the time the lane names, the ship is where the lane says, unharmed.
    const hull = run.ship.hull;
    advance(run, 200, { warp: true }, () => run.clock >= lane.time || !!run.ended);
    const at = relative(run.world, world);
    check(!run.ended && run.ship.hull > hull - 3, `${what}: ${run.ended ? run.ended.text : `the lane cost ${(hull - run.ship.hull).toFixed(0)} hull`}`);
    check(Math.abs(at.dist - lane.distance) < 0.03 * lane.distance + 5, `${what}: at ${at.dist.toFixed(0)} m from ${world.name}, the lane said ${lane.distance.toFixed(0)}`);
    lines.push(`${what}: ${port.station!.name}, pass at ${lane.distance.toFixed(0)} m and ${lane.speed.toFixed(0)} m/s`);

    // Landing at the port ends the lane, and pays the first jump.
    touchDown(run, port);
    check(run.lane === null, `${what}: the lane is still there after landing`);
    check(run.stage === FIRST_JUMP_STAGE + 1 && run.score === 200 + 400 + 900, `${what}: stage ${run.stage}, score ${run.score}`);
  }
  note(lines.join('; '));
  check(lanes >= 3, `only ${lanes} of 4 jumps ended on a lane`);
});

suite('Dialogue, hints and the record');

test('dialogue can be skipped line by line, all at once, or switched off', () => {
  const m = new Messages();
  m.say('Rosa', 'one');
  m.say('Rosa', 'two');
  m.say('Rosa', 'three');
  m.update(0.1);
  check(m.current?.text === 'one' && m.waiting === 2, 'the first line is not up');
  m.skip();
  m.update(0.016);
  check(m.current?.text === 'two', 'skipping does not bring the next line');
  m.skipAll();
  m.update(0.016);
  check(m.current === null && m.waiting === 0 && m.quiet, 'something is left after skipping everything');
  m.dialogue = false;
  m.say('Rosa', 'four');
  m.update(0.016);
  check(m.current === null, 'dialogue is spoken while switched off');
  // A line goes away by itself, too.
  m.dialogue = true;
  m.say('Rosa', 'five');
  m.update(0.016);
  for (let i = 0; i < 600 && m.current; i++) m.update(1 / 60);
  check(m.current === null, 'a line stays for ever');
});

test('hints never queue: one is shown, one may wait, the rest are not taken', () => {
  const m = new Messages();
  check(m.hint('first'), 'a hint was refused on an empty channel');
  m.update(0.016);
  check(m.current?.kind === 'hint' && m.current.text === 'first', 'the hint is not up');
  check(!m.hint('second'), 'a second hint was taken while the first had just appeared');
  for (let i = 0; i < 6 * 60; i++) m.update(1 / 60);
  check(m.hint('second'), 'a hint was refused after the first had its time');
  check(!m.hint('third'), 'two hints are waiting');
  check(m.waiting <= 1, `${m.waiting} lines waiting`);
  for (let i = 0; i < 2 * 60; i++) m.update(1 / 60);
  check(m.current?.text === 'second', 'the waiting hint did not come up');
  // A hint goes ahead of story lines that are waiting, after a moment for the line on screen.
  const talk = new Messages();
  talk.say('Rosa', 'a long story line that would stay up for quite a while if nothing else happened');
  talk.say('Rosa', 'and another');
  talk.update(0.016);
  check(talk.hint('now'), 'a hint was refused during dialogue');
  for (let i = 0; i < 4 * 60; i++) talk.update(1 / 60);
  check(talk.current?.text === 'now', 'the hint did not go ahead of the story');
  talk.hints = false;
  check(!talk.hint('off'), 'a hint was taken with hints switched off');
});

test('a new pilot is told how to lift off, on keyboard and on touch', () => {
  for (const touch of [false, true]) {
    const run = new Run(21, touch, true);
    run.messages.skipAll();
    advance(run, 3);
    const engine = touch ? 'ENGINE' : 'SPACE';
    check(run.cue === `HOLD ${engine} TO LIFT OFF`, `cue: ${run.cue}`);
    check(run.messages.current?.kind === 'hint' && run.messages.current.text.includes(`Hold ${engine}`), `hint: ${run.messages.current?.text}`);
    advance(run, 1.5, { engine: true });
    check(run.ship.landed < 0 && run.cue === null, `cue after lift-off: ${run.cue}`);
  }
});

test('the best score and the settings are kept between runs', () => {
  const g = globalThis as { window?: unknown };
  const store = new Map<string, string>();
  g.window = { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } };
  try {
    const fresh = loadSave();
    check(fresh.best === 0 && fresh.sound && fresh.hints && !fresh.trained, 'defaults');
    check(recordScore(fresh, 660), 'a first score is not a best');
    check(!recordScore(fresh, 300) && fresh.best === 660, 'a lower score replaced the best');
    fresh.sound = false;
    fresh.trained = true;
    storeSave(fresh);
    const again = loadSave();
    check(again.best === 660 && !again.sound && again.trained && again.music, 'the save did not come back');
    // A damaged save is ignored, not fatal.
    store.set([...store.keys()][0]!, '{not json');
    check(loadSave().best === 0, 'a damaged save was read');
    g.window = { localStorage: { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } } };
    check(loadSave().best === 0, 'blocked storage is fatal');
    storeSave(fresh);
  } finally {
    delete g.window;
  }
  check(loadSave().best === 0, 'no storage at all is fatal');
});
