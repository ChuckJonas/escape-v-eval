// Loads the game's non-DOM scripts into Node for physics tests.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
function load(files) {
  const ctx = { console, Math, Float64Array, Int16Array, Int32Array, Uint8Array, Object, Array, Map, Set, JSON, Number, String, Infinity, NaN, isFinite, performance: { now: () => Date.now() } };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'), ctx, { filename: f });
  return ctx.EV;
}
module.exports = { load, CORE: ['util.js', 'config.js', 'upgrades.js', 'universe.js', 'physics.js', 'ship.js', 'predict.js', 'sim.js'] };
