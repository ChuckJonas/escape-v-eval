import { wrapAngle } from "../js/util.js";
import { gravityAt } from "../js/physics.js";

/** A test pilot restricted to the same binary flight controls as the keyboard.
 * It reads guidance state; it never assigns position, velocity, fuel or hull. */
export function flyFirstContract(
  game,
  maxSeconds = 60,
  onFrame = null,
  targetId = null,
) {
  if (!game.started) game.begin();
  let boosting = true;
  const contacts = [];
  const resolve = game.resolveImpact.bind(game);
  game.resolveImpact = (impact) => {
    contacts.push({
      time: game.time,
      body: impact.body.name,
      speed: impact.speed,
    });
    resolve(impact);
  };
  const wanted = targetId || game.targetId;
  for (
    let frame = 0;
    frame < maxSeconds * 60 && !game.over && game.stage === 0;
    frame++
  ) {
    const { ship: s, time } = game,
      target = game.targetState();
    if (!target) break;
    const dx = target.x - s.x,
      dy = target.y - s.y;
    const targetBody = game.universe.body(wanted);
    const distance = Math.hypot(dx, dy),
      altitude = distance - targetBody.radius;
    const before = game.bodyState(wanted, time - 0.004),
      after = game.bodyState(wanted, time + 0.004);
    if (!before || !after) break;
    if (
      boosting &&
      game.gravity.nearest.body.id === "s0-p0" &&
      game.gravity.nearest.altitude > 23
    )
      boosting = false;
    const desiredSpeed = Math.max(
      0.2,
      Math.min(9, Math.sqrt(2 * s.thrust * 0.25 * Math.max(0, altitude))),
    );
    const gravity = gravityAt(game.universe, s, time);
    const controlX =
      ((dx / distance) * desiredSpeed - (s.vx - target.vx)) * 2 +
      (after.vx - before.vx) / 0.008 -
      gravity.ax;
    const controlY =
      ((dy / distance) * desiredSpeed - (s.vy - target.vy)) * 2 +
      (after.vy - before.vy) / 0.008 -
      gravity.ay;
    const heading = boosting ? s.angle : Math.atan2(controlY, controlX);
    const error = wrapAngle(heading - s.angle),
      alpha = error * 12 - s.omega * 6;
    const turn = boosting || Math.abs(alpha) <= 0.1 ? 0 : Math.sign(alpha);
    const thrust =
      boosting ||
      (Math.abs(error) < 0.18 &&
        controlX * Math.cos(s.angle) + controlY * Math.sin(s.angle) > 0.2);
    if (onFrame)
      onFrame({
        game,
        target,
        distance,
        altitude,
        relativeSpeed: Math.hypot(s.vx - target.vx, s.vy - target.vy),
        controlX,
        controlY,
        error,
        thrust,
        boosting,
      });
    game.step(1 / 60, { turn, thrust, prograde: false, retrograde: false });
  }
  game.resolveImpact = resolve;
  return {
    success: game.stage > 0,
    seconds: game.time,
    landed: game.ship.landed,
    hull: game.ship.hull,
    fuel: game.ship.fuel,
    money: game.money,
    contacts,
  };
}
