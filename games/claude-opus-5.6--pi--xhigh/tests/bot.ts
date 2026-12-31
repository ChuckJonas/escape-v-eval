/**
 * Plays whole runs without a screen. The bot uses the autopilot, so it flies
 * exactly by the guidance that players see. Used to check that generated
 * missions can be flown, and to balance fuel, pay, and flight times.
 *
 *   node tests/bot.ts [first seed] [number of runs] [minutes per run] [-v] [-z] [--novice]
 *
 * -v prints the log of the run, and -z the last seconds before a loss. With
 * --novice the autopilot stays off. Instead a clumsy pilot reads the words next
 * to the ship and presses the keys that they name, a quarter of a second late.
 */
import { wrapAngle } from '../src/core/math.ts';
import { cueWords, type CueWords } from '../src/nav/cueText.ts';
import { aligned } from '../src/nav/director.ts';
import { Game, type PilotInput } from '../src/game/game.ts';
import { MAX_SIDE_MISSIONS } from '../src/game/missionLog.ts';
import { currentStep } from '../src/game/missions.ts';
import { upgrade } from '../src/game/upgrades.ts';

const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const verbose = process.argv.includes('-v');
const trace = process.argv.includes('-z');
const novice = process.argv.includes('--novice');
const firstSeed = Number(args[0] ?? 1);
const runs = Number(args[1] ?? 5);
const minutes = Number(args[2] ?? 30);

const IDLE: PilotInput = { left: false, right: false, prograde: false, retrograde: false, engine: false, warp: true };

/** What a sensible player buys, in this order. */
const SHOPPING = [
  'engine-heron', 'tank-long', 'legs', 'heatshield', 'engine-condor', 'tank-double', 'leadcoat', 'hull',
  'engine-shearwater', 'tank-leviathan',
];

const REACTION_FRAMES = 15;

/** Does what the cue says, late and roughly. */
class NovicePilot {
  private readonly seen: Array<{ words: CueWords; off: number }> = [];

  keys(game: Game, time: number): PilotInput {
    const { cue } = game.director;
    const v = game.travelVelocity();
    const backward = cue.heading !== null && Math.abs(wrapAngle(cue.heading - Math.atan2(-v.y, -v.x))) < 0.35;
    this.seen.push({
      words: cueWords(cue, aligned(game.ship, cue), game.ship.power > 0, backward, false),
      off: cue.heading === null ? 0 : wrapAngle(cue.heading - game.ship.angle),
    });
    if (this.seen.length > REACTION_FRAMES) this.seen.shift();
    const { words, off } = this.seen[0]!;
    const keys = { ...IDLE, warp: words.control === 'warp' };
    const steer = (limit: number) => {
      const { spin } = game.ship;
      const soon = off - spin * 0.35 - (spin * Math.abs(spin)) / 10;
      keys.left = soon < -limit;
      keys.right = soon > limit;
    };
    if (words.control === 'turn') steer(0.1);
    if (words.control === 'retrograde') keys.retrograde = true;
    if (words.control === 'engine') {
      const tapping = words.hint.startsWith('tap');
      keys.engine = !tapping || time % 0.42 < 0.24;
      if (words.title === 'SLOW DOWN' || words.title === 'BRAKE') keys.retrograde = true;
      else if (!game.ship.landed && time % 0.3 < 0.08) steer(0.07);
    }
    return keys;
  }
}

interface RunReport {
  seed: number;
  score: number;
  tier: number;
  minutes: number;
  missions: number;
  drones: number;
  cause: string;
}

function playRun(seed: number): RunReport {
  const game = new Game(seed);
  const log = (text: string) => {
    if (verbose) console.log(`${(game.time / 60).toFixed(1).padStart(5)} min  ${text}`);
  };
  let drones = 0;
  let realSeconds = 0;
  let missionStart = 0;
  if (!novice) game.loadout.modules.push('autopilot');
  const pilot = new NovicePilot();
  game.events.on('missionDone', ({ mission, pay, bonus }) => {
    log(`done "${mission.title}" +${pay}+${bonus} in ${(realSeconds - missionStart).toFixed(0)} s real, `
      + `fuel ${game.ship.fuel.toFixed(1)}, hull ${game.ship.hull.toFixed(0)}, money ${game.money}`);
    missionStart = realSeconds;
  });
  game.events.on('systemEntered', ({ system }) => log(`== ${system.name}, tier ${system.tier}, ${system.archetype}`));
  game.events.on('landed', ({ body, speed, damage }) => log(`landed on ${body.name} at ${speed.toFixed(1)}, damage ${damage.toFixed(0)}`));
  game.events.on('hit', ({ damage }) => log(`hit ${damage.toFixed(0)}`));
  game.events.on('droneArrived', ({ fee }) => { drones++; log(`drone, fee ${fee}`); });
  game.events.on('addressBook', ({ body, pay }) => log(`address ${body.name} +${pay}`));

  // With -z, the last seconds before a loss are printed in detail.
  const blackBox: string[] = [];
  let parked = 0;
  while (!game.over && realSeconds < minutes * 60) {
    if (game.port && parked++ === 0) visitPort(game, log);
    if (!game.port) parked = 0;
    game.setAutopilot(true);
    game.frame(1 / 60, novice ? pilot.keys(game, realSeconds) : IDLE);
    realSeconds += 1 / 60;
    if (trace && Math.round(realSeconds * 60) % 15 === 0) {
      blackBox.push(flightLine(game));
      if (blackBox.length > 120) blackBox.shift();
    }
    if (Math.round(realSeconds * 60) % 7200 === 0) {
      const { cue } = game.director;
      log(`... ${currentTitle(game)}, ${game.region?.name ?? 'open space'}, fuel ${game.ship.fuel.toFixed(1)}, `
        + `to go ${cue.deltaV.toFixed(0)} m/s, next in ${cue.countdown.toFixed(0)} s`);
    }
  }
  if (trace) console.log(blackBox.join('\n'));
  if (game.over) log(`LOST: ${game.over.cause}  (${currentTitle(game)}) in ${game.system.name} ${game.system.archetype}`);
  return {
    seed, score: game.score, tier: game.system.tier, minutes: realSeconds / 60,
    missions: game.stats.missions, drones, cause: game.over?.cause ?? 'alive',
  };
}

function flightLine(game: Game): string {
  const { ship, director: { cue }, path } = game;
  const state = game.stateRelativeTo(game.log.targetBody);
  return `${game.time.toFixed(1)} ${cue.phase} go ${cue.deltaV.toFixed(0)} cd ${cue.countdown.toFixed(1)} `
    + `thr ${cue.throttle.toFixed(2)} pow ${ship.power.toFixed(2)} off ${((cue.heading ?? ship.angle) - ship.angle).toFixed(2)} `
    + `| ${state.body.name} alt ${state.altitude.toFixed(0)} v ${state.speed.toFixed(0)} climb ${state.climb.toFixed(0)} `
    + `| in ${game.region?.name ?? '-'} hits ${path.contact?.rock ? 'rock' : path.hitBody?.name ?? '-'} ${path.timeToContact(game.step).toFixed(1)} `
    + `fuel ${ship.fuel.toFixed(1)}`;
}

function currentTitle(game: Game): string {
  const m = game.log.targetMission;
  return m ? `${m.title}: ${currentStep(m).kind}, ${game.director.cue.phase}` : 'free flight';
}

function visitPort(game: Game, log: (text: string) => void): void {
  game.services.repair(Infinity);
  game.services.buyFuel(Infinity);
  if (game.port!.port!.yard) {
    for (const id of SHOPPING) {
      const reserve = 120;
      if (upgrade(id).tier <= game.system.tier && !game.services.buyProblem(id) && game.money > upgrade(id).price + reserve) {
        game.services.buy(id);
        log(`bought ${id}`);
      }
    }
    game.services.buyFuel(Infinity);
  }
  for (const offer of [...game.log.board(game.port!)]) {
    if (game.log.side.length >= Math.min(1, MAX_SIDE_MISSIONS)) break;
    if (offer.risk > 3 || offer.kind === 'assist' || offer.kind === 'longhaul') continue;
    if (offer.steps.some((s) => s.kind === 'land' && game.liftRatio(game.universe.body(s.bodyId)) < 1.3)) continue;
    game.log.accept(offer);
    log(`accepted "${offer.title}" for ${offer.reward}`);
  }
}

const reports: RunReport[] = [];
for (let seed = firstSeed; seed < firstSeed + runs; seed++) {
  const report = playRun(seed);
  reports.push(report);
  console.log(
    `seed ${seed}: score ${report.score}, tier ${report.tier}, ${report.missions} missions, `
    + `${report.minutes.toFixed(1)} min, ${report.drones} drones, ${report.cause}`,
  );
}
