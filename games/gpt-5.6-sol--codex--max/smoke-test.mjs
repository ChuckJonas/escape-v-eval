// Integration harness used during development.
// Run a server on :4173 and Chrome with --remote-debugging-port=9222, then run: node smoke-test.mjs
const endpoint = 'http://127.0.0.1:9222';
const page = await (await fetch(`${endpoint}/json/new?http://127.0.0.1:4173/`, { method: 'PUT' })).json();
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let serial = 0;
const waiting = new Map();
const events = [];
socket.addEventListener('message', event => {
  const data = JSON.parse(event.data);
  if (data.id && waiting.has(data.id)) {
    waiting.get(data.id)(data);
    waiting.delete(data.id);
  } else if (data.method === 'Runtime.exceptionThrown' || data.method === 'Log.entryAdded') events.push(data);
});
const send = (method, params = {}) => new Promise(resolve => {
  const id = ++serial;
  waiting.set(id, resolve);
  socket.send(JSON.stringify({ id, method, params }));
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = async expression => {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.text);
  return reply.result?.result?.value;
};
const key = async (type, keyName, code, vk) => send('Input.dispatchKeyEvent', { type, key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await sleep(1300);

const initial = await evaluate(`({
  landed: escapeV.ship.landedOn,
  objective: escapeV.selectedMission().type,
  hull: escapeV.ship.hull,
  fuel: escapeV.ship.fuel,
  bodyCount: escapeV.system.bodies.length,
  prediction: !!escapeV.prediction
})`);

await key('rawKeyDown', ' ', 'Space', 32);
await sleep(4300);
await key('keyUp', ' ', 'Space', 32);
await sleep(700);
const afterLaunch = await evaluate(`({
  landed: escapeV.ship.landedOn,
  altitude: escapeV.nearestBodyAt(escapeV.ship.x, escapeV.ship.y).altitude,
  objective: escapeV.selectedMission()?.type,
  speed: Math.hypot(...Object.values(escapeV.relativeVelocity())),
  fuel: escapeV.ship.fuel,
  score: escapeV.score,
  predictionPoints: escapeV.prediction?.points.length,
  ended: escapeV.ended
})`);

await key('rawKeyDown', 'ArrowLeft', 'ArrowLeft', 37);
await sleep(450);
await key('keyUp', 'ArrowLeft', 'ArrowLeft', 37);
await sleep(900);
const rotation = await evaluate(`({ rate: escapeV.ship.angularVelocity, stabilizer: escapeV.ship.stabilizer, torque: escapeV.ship.rcsTorque })`);

await key('rawKeyDown', 't', 'KeyT', 84);
await key('keyUp', 't', 'KeyT', 84);
await sleep(250);
const map = await evaluate(`({ overlay: escapeV.overlay, paused: escapeV.paused, cards: document.querySelectorAll('.nav-card').length })`);
await key('rawKeyDown', 't', 'KeyT', 84);
await key('keyUp', 't', 'KeyT', 84);
await sleep(150);

const coastAccuracy = await evaluate(`(() => {
  escapeV.paused = true;
  escapeV.clearHeldControls();
  escapeV.ship.enginePower = 0;
  escapeV.computePrediction();
  const expected = escapeV.prediction.points.reduce((best, p) => Math.abs(p.elapsed - 5) < Math.abs(best.elapsed - 5) ? p : best);
  const targetElapsed = expected.elapsed;
  const steps = Math.round(targetElapsed / (1 / 120));
  for (let i = 0; i < steps && !escapeV.ended; i++) escapeV.physicsStep(1 / 120, 1);
  const error = Math.hypot(escapeV.ship.x - expected.x, escapeV.ship.y - expected.y);
  return { targetElapsed, error, ended: escapeV.ended };
})()`);

const station = await evaluate(`(() => {
  escapeV.startRun();
  escapeV.openStation();
  return { overlay: escapeV.overlay, title: document.getElementById('station-title').textContent, upgrades: document.querySelectorAll('.upgrade-card').length };
})()`);

const surfaceTests = await evaluate(`(() => {
  const takeoffs = [];
  for (const angle of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
    escapeV.startRun();
    escapeV.paused = true;
    const body = escapeV.bodyById.get('pica');
    const state = escapeV.bodyState(body, escapeV.simTime);
    escapeV.ship.landedAngle = angle;
    escapeV.ship.angle = angle;
    escapeV.ship.x = state.x + Math.cos(angle) * (body.radius + 2.6);
    escapeV.ship.y = state.y + Math.sin(angle) * (body.radius + 2.6);
    escapeV.keys.thrust = true;
    for (let i = 0; i < 150 && !escapeV.ended; i++) escapeV.physicsStep(1 / 120, 1);
    escapeV.keys.thrust = false;
    const nearest = escapeV.nearestBodyAt(escapeV.ship.x, escapeV.ship.y);
    takeoffs.push({ angle, airborne: !escapeV.ship.landedOn, altitude: nearest.altitude, ended: escapeV.ended });
  }
  escapeV.startRun();
  escapeV.paused = true;
  const body = escapeV.bodyById.get('pica');
  const state = escapeV.bodyState(body, escapeV.simTime);
  escapeV.ship.landedOn = null;
  escapeV.ship.x = state.x + body.radius + 2.6 + 1.2;
  escapeV.ship.y = state.y;
  escapeV.ship.vx = state.vx - .35;
  escapeV.ship.vy = state.vy;
  escapeV.ship.angle = 0;
  escapeV.ship.collisionGrace = 0;
  let contact = null;
  for (let i = 0; i < 500 && !escapeV.ship.landedOn && !escapeV.ended; i++) {
    const current = escapeV.bodyState(body, escapeV.simTime);
    const dx = escapeV.ship.x - current.x, dy = escapeV.ship.y - current.y;
    contact = {
      altitude: Math.hypot(dx, dy) - body.radius - 2.6,
      speed: Math.hypot(escapeV.ship.vx - current.vx, escapeV.ship.vy - current.vy),
      angle: Math.abs(Math.atan2(Math.sin(escapeV.ship.angle - Math.atan2(dy, dx)), Math.cos(escapeV.ship.angle - Math.atan2(dy, dx))))
    };
    escapeV.physicsStep(1 / 120, 1);
  }
  return { takeoffs, landing: { body: escapeV.ship.landedOn, hull: escapeV.ship.hull, ended: escapeV.ended, contact } };
})()`);

const transit = await evaluate(`(() => {
  escapeV.closeOverlay('station');
  const gate = escapeV.bodyById.get('outgate');
  const state = escapeV.bodyState(gate, escapeV.simTime);
  escapeV.ship.landedOn = null;
  escapeV.ship.x = state.x; escapeV.ship.y = state.y;
  escapeV.ship.vx = state.vx; escapeV.ship.vy = state.vy;
  escapeV.checkGateTransit();
  if (escapeV.pendingJump) escapeV.jumpToNextSystem();
  return { systemIndex: escapeV.system.index, bodyCount: escapeV.system.bodies.length, missions: escapeV.missions.length, target: escapeV.selectedMission()?.type };
})()`);

const proceduralGeneration = await evaluate(`(() => {
  const summaries = [];
  for (let i = 0; i < 12; i++) {
    escapeV.jumpToNextSystem();
    const states = escapeV.allBodyStates(escapeV.simTime);
    summaries.push({
      index: escapeV.system.index,
      bodies: escapeV.system.bodies.length,
      planets: escapeV.system.bodies.filter(body => body.kind === 'planet').length,
      markets: escapeV.system.bodies.filter(body => body.services?.upgrades?.length).length,
      valid: [...states.values()].every(state => Object.values(state).every(Number.isFinite)) && !!escapeV.bodyById.get('outgate')
    });
  }
  return { finalIndex: escapeV.system.index, valid: summaries.every(system => system.valid && system.planets >= 3 && system.markets >= 1), minBodies: Math.min(...summaries.map(system => system.bodies)), maxBodies: Math.max(...summaries.map(system => system.bodies)) };
})()`);

const warpAuthority = await evaluate(`(() => {
  const originalAcceleration = escapeV.accelerationAt;
  escapeV.accelerationAt = () => ({ x: 0, y: 0 });
  const runBurn = warp => {
    escapeV.startRun(); escapeV.paused = true;
    escapeV.ship.landedOn = null; escapeV.ship.x = 5000; escapeV.ship.y = 5000;
    escapeV.ship.vx = 0; escapeV.ship.vy = 0; escapeV.ship.angle = 0; escapeV.ship.enginePower = 0;
    escapeV.keys.thrust = true;
    for (let i = 0; i < 120 * warp; i++) escapeV.physicsStep(1 / 120, warp);
    escapeV.keys.thrust = false;
    return { dv: escapeV.ship.vx, fuelUsed: 100 - escapeV.ship.fuel };
  };
  const normal = runBurn(1), warp4 = runBurn(4);
  escapeV.accelerationAt = originalAcceleration;
  return { normal, warp4, delta: Math.abs(normal.dv - warp4.dv) };
})()`);

await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
await evaluate(`escapeV.startRun()`);
await sleep(200);
const thrustRect = await evaluate(`(() => { const r = document.getElementById('touch-thrust').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: thrustRect.x, y: thrustRect.y, id: 1, radiusX: 2, radiusY: 2 }] });
await sleep(2100);
await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await sleep(250);
const mobileFlight = await evaluate(`({ airborne: !escapeV.ship.landedOn, fuel: escapeV.ship.fuel, width: innerWidth, height: innerHeight })`);
const mapRect = await evaluate(`(() => { const r = document.querySelector('[data-action="map"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const mapHitTarget = await evaluate(`document.elementFromPoint(${mapRect.x}, ${mapRect.y})?.getAttribute('data-action') || document.elementFromPoint(${mapRect.x}, ${mapRect.y})?.id`);
await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: mapRect.x, y: mapRect.y, id: 2, radiusX: 2, radiusY: 2 }] });
await sleep(80);
const mapDuringTouch = await evaluate(`escapeV.overlay`);
await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await sleep(180);
const mobileMap = await evaluate(`({ overlay: escapeV.overlay, mapHeight: document.querySelector('.map-layout').getBoundingClientRect().height, cards: document.querySelectorAll('.nav-card').length })`);
await evaluate(`escapeV.closeOverlay('map')`);
const zoomBefore = await evaluate(`escapeV.camera.userZoom`);
await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 155, y: 320, id: 3 }, { x: 235, y: 320, id: 4 }] });
await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 115, y: 320, id: 3 }, { x: 275, y: 320, id: 4 }] });
await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await sleep(120);
const zoomAfter = await evaluate(`escapeV.camera.userZoom`);

const report = {
  initial, afterLaunch, rotation, map, coastAccuracy, station, surfaceTests, transit, proceduralGeneration, warpAuthority,
  mobile: { flight: mobileFlight, map: mobileMap, mapRect, mapHitTarget, mapDuringTouch, zoomBefore, zoomAfter },
  runtimeEvents: events.map(event => ({ method: event.method, text: event.params?.entry?.text || event.params?.exceptionDetails?.text, level: event.params?.entry?.level }))
};
const checks = {
  startsSafely: initial.landed === 'pica' && initial.objective === 'launch' && initial.hull === 100,
  launchesAndAdvances: afterLaunch.landed === null && afterLaunch.objective === 'rendezvous' && afterLaunch.score === 70,
  stabilizerStopsRotation: Math.abs(rotation.rate) < .03 && rotation.stabilizer,
  mapPopulates: map.overlay === 'map' && map.paused && map.cards >= 10,
  coastPredictionTracks: coastAccuracy.error < .01 && !coastAccuracy.ended,
  stationOpens: station.overlay === 'station' && station.upgrades > 0,
  everySideLaunches: surfaceTests.takeoffs.every(test => test.airborne && !test.ended),
  safeLandingIsSafe: surfaceTests.landing.body === 'pica' && surfaceTests.landing.hull === 100,
  relayGeneratesSystem: transit.systemIndex === 1 && transit.missions === 3,
  proceduralChainContinues: proceduralGeneration.finalIndex === 13 && proceduralGeneration.valid,
  warpKeepsAuthority: warpAuthority.delta < .1 && Math.abs(warpAuthority.normal.fuelUsed - warpAuthority.warp4.fuelUsed) < .02,
  phoneControlsWork: mobileFlight.airborne && mobileMap.overlay === 'map' && zoomAfter < zoomBefore,
  noRuntimeErrors: report.runtimeEvents.length === 0
};
report.checks = checks;
report.passed = Object.values(checks).every(Boolean);
console.log(JSON.stringify(report, null, 2));
socket.close();
await fetch(`${endpoint}/json/close/${page.id}`);
if (!report.passed) process.exitCode = 1;
