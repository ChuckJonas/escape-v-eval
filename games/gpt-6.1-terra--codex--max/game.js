/* Escape V — all distances, speeds and times use the game's scaled metres and seconds. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const canvas = $("space"),
    ctx = canvas.getContext("2d");
  const mapCanvas = $("map-canvas"),
    mapCtx = mapCanvas.getContext("2d");
  const TAU = Math.PI * 2,
    DT = 1 / 60,
    CELL = 3600,
    SHIP_R = 5;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const length = (x, y) => Math.hypot(x, y);
  const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  const lerp = (a, b, t) => a + (b - a) * t;
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const distFmt = (n) =>
    n >= 1000
      ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + " km"
      : Math.max(0, Math.round(n)) + " m";
  const seeded = (n) => {
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const hash = (x, y, s = 0) =>
    Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(s, 83492791);
  const nameA = [
    "Aster",
    "Nacre",
    "Vesper",
    "Lumen",
    "Iona",
    "Cinder",
    "Hesper",
    "Orison",
    "Peregrine",
    "Sable",
    "Halo",
    "Tern",
    "Cairn",
    "Mica",
    "Esker",
    "Nim",
  ];
  const nameB = [
    "Reach",
    "Drift",
    "Gate",
    "Field",
    "Hollow",
    "Arc",
    "Sound",
    "Point",
    "Vale",
    "Belt",
    "Crossing",
    "Wake",
  ];
  const colors = [
    "#9abda7",
    "#ce9e78",
    "#809ea9",
    "#bba697",
    "#aab7c3",
    "#c4a878",
    "#8ea997",
  ];
  let S,
    W = innerWidth,
    H = innerHeight,
    DPR = 1,
    last = 0,
    accumulator = 0,
    predictionClock = 0,
    uiClock = 0,
    mapClock = 0;
  let systems = new Map(),
    keys = Object.create(null),
    pointers = new Map(),
    pinchDistance = 0;
  let camera = { x: 0, y: 0, scale: 1 },
    manualZoom = 1,
    prediction = null,
    audioCtx = null,
    engineOsc = null,
    engineGain = null,
    messageTimer = 0;
  let best = 0;
  try {
    best = Number(localStorage.getItem("escapeVBest") || 0);
  } catch (e) {}
  let soundOn = true;
  try {
    soundOn = localStorage.getItem("escapeVSound") !== "off";
  } catch (e) {}

  function makeSystem(ix, iy) {
    const key = ix + "," + iy;
    if (systems.has(key)) return systems.get(key);
    const seed = S.seed,
      r = (n) => seeded(hash(ix, iy, seed + n * 817));
    const tier = Math.floor(Math.hypot(ix, iy));
    const home = ix === 0 && iy === 0;
    const system = {
      ix,
      iy,
      x: ix * CELL,
      y: iy * CELL,
      tier,
      name: home
        ? "Solace"
        : nameA[Math.floor(r(1) * nameA.length)] +
          " " +
          nameB[Math.floor(r(2) * nameB.length)],
      bodies: [],
    };
    const add = (
      name,
      type,
      radius,
      mu,
      orbit,
      phase,
      parent,
      color,
      station,
      upgrades,
    ) => {
      const b = {
        id: key + ":" + system.bodies.length,
        system,
        name,
        type,
        radius,
        mu,
        orbit,
        phase,
        parent,
        color,
        station,
        upgrades,
      };
      b.omega = parent
        ? Math.sqrt(parent.mu / Math.pow(orbit, 3)) *
          (r(system.bodies.length + 23) < 0.14 ? -1 : 1)
        : 0;
      system.bodies.push(b);
      return b;
    };
    const star = add(
      home ? "Solace" : system.name,
      typeStar(),
      100 + Math.min(tier, 8) * 2,
      150000 * (1 + Math.min(tier, 40) * 0.03),
      0,
      0,
      null,
      "#edc38f",
      false,
      false,
    );
    const homePhase = home ? Math.PI + (r(20) - 0.5) * 0.22 : r(3) * TAU;
    const homePlanet = add(
      home ? "Haven" : nameA[Math.floor(r(5) * nameA.length)] + " I",
      "planet",
      70,
      34000 * (1 + Math.min(tier, 30) * 0.045),
      900,
      homePhase,
      star,
      home ? "#8fb3a7" : colors[Math.floor(r(6) * colors.length)],
      true,
      true,
    );
    const moon = add(
      home ? "Morrow" : nameA[Math.floor(r(7) * nameA.length)] + " Minor",
      "moon",
      20,
      2000,
      240,
      home ? -0.45 : r(8) * TAU,
      homePlanet,
      home ? "#d4b69a" : colors[Math.floor(r(9) * colors.length)],
      true,
      home || r(10) > 0.45,
    );
    add(
      home ? "Ember" : nameA[Math.floor(r(11) * nameA.length)] + " II",
      "planet",
      32,
      4500 * (1 + Math.min(tier, 30) * 0.045),
      500,
      r(12) * TAU,
      star,
      "#c98369",
      true,
      r(13) > 0.45,
    );
    add(
      home ? "Bracken" : nameA[Math.floor(r(14) * nameA.length)] + " III",
      "planet",
      86,
      18000 * (1 + Math.min(tier, 30) * 0.045),
      1400,
      r(15) * TAU,
      star,
      "#acaa92",
      true,
      r(16) > 0.3,
    );
    if (!home && r(17) > 0.4)
      add(
        nameA[Math.floor(r(18) * nameA.length)] + " IV",
        "planet",
        60,
        10000 * (1 + Math.min(tier, 30) * 0.045),
        1650,
        r(19) * TAU,
        star,
        colors[Math.floor(r(21) * colors.length)],
        true,
        r(22) > 0.5,
      );
    system.star = star;
    system.home = homePlanet;
    system.moon = moon;
    systems.set(key, system);
    return system;
  }
  function typeStar() {
    return "star";
  }
  function bodyAt(b, t) {
    if (!b.parent) return { x: b.system.x, y: b.system.y, vx: 0, vy: 0 };
    const p = bodyAt(b.parent, t),
      a = b.phase + b.omega * t,
      c = Math.cos(a),
      s = Math.sin(a);
    return {
      x: p.x + c * b.orbit,
      y: p.y + s * b.orbit,
      vx: p.vx - s * b.orbit * b.omega,
      vy: p.vy + c * b.orbit * b.omega,
    };
  }
  function around(x, y) {
    const ix = Math.round(x / CELL),
      iy = Math.round(y / CELL),
      result = [];
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) result.push(makeSystem(ix + i, iy + j));
    return result;
  }
  function gravity(x, y, t) {
    let ax = 0,
      ay = 0,
      strongest = null,
      strongestForce = 0,
      totalForce = 0;
    const sources = [];
    for (const sys of around(x, y)) {
      const centerDist = Math.hypot(sys.x - x, sys.y - y),
        fade = clamp((2500 - centerDist) / 400, 0, 1);
      for (let i = 0; i < sys.bodies.length; i++) {
        const b = sys.bodies[i],
          weight = i === 0 ? 1 : fade;
        if (weight <= 0) continue;
        const p = i === 0 ? { x: sys.x, y: sys.y } : bodyAt(b, t),
          dx = p.x - x,
          dy = p.y - y;
        let d2 = dx * dx + dy * dy,
          d = Math.sqrt(d2);
        d2 = Math.max(d2, b.radius * b.radius * 0.25);
        const k = (b.mu * weight) / (d2 * Math.max(d, b.radius * 0.5)),
          force = (b.mu * weight) / d2;
        ax += dx * k;
        ay += dy * k;
        totalForce += force;
        sources.push({ b, p, weight });
        if (force > strongestForce) {
          strongestForce = force;
          strongest = { b, p };
        }
      }
    }
    // The bodies follow prescribed Kepler tracks rather than pulling on one another.
    // Near a dominant body, remove the uniform acceleration that its track does not
    // include. Tidal differences remain. Fade the correction out in open space.
    if (strongest && strongest.b.parent) {
      const ratio =
        strongestForce / Math.max(0.00001, totalForce - strongestForce);
      let blend = clamp((ratio - 0.8) / 1.2, 0, 1);
      blend = blend * blend * (3 - 2 * blend);
      if (blend > 0) {
        let actualX = 0,
          actualY = 0;
        for (const source of sources) {
          if (source.b === strongest.b) continue;
          const dx = source.p.x - strongest.p.x,
            dy = source.p.y - strongest.p.y;
          const d2 = Math.max(
              dx * dx + dy * dy,
              source.b.radius * source.b.radius * 0.25,
            ),
            d = Math.sqrt(d2),
            k = (source.b.mu * source.weight) / (d2 * d);
          actualX += dx * k;
          actualY += dy * k;
        }
        let expectedX = 0,
          expectedY = 0,
          child = strongest.b;
        while (child.parent) {
          const c = bodyAt(child, t),
            p = bodyAt(child.parent, t),
            k = child.parent.mu / Math.pow(child.orbit, 3);
          expectedX += (p.x - c.x) * k;
          expectedY += (p.y - c.y) * k;
          child = child.parent;
        }
        ax += (expectedX - actualX) * blend;
        ay += (expectedY - actualY) * blend;
      }
    }
    return { x: ax, y: ay };
  }
  function localBodies(x, y, includeFar = false) {
    const arr = [];
    for (const sys of around(x, y)) {
      arr.push(sys.star);
      if (includeFar || Math.hypot(sys.x - x, sys.y - y) < 2600)
        arr.push(...sys.bodies.slice(1));
    }
    return arr;
  }
  function nearestInfo(x, y, t) {
    let nearest = null,
      altitude = Infinity,
      dominant = null,
      strength = -1;
    for (const b of localBodies(x, y)) {
      const p = bodyAt(b, t),
        d = Math.hypot(x - p.x, y - p.y),
        alt = d - b.radius;
      if (alt < altitude) {
        altitude = alt;
        nearest = b;
      }
      const force = b.mu / Math.max(1, d * d);
      if (force > strength) {
        strength = force;
        dominant = b;
      }
    }
    return { nearest, altitude, dominant, strength };
  }
  function bodyById(id) {
    if (!id) return null;
    const parts = id.split(":");
    const xy = parts[0].split(",").map(Number);
    return makeSystem(xy[0], xy[1]).bodies[Number(parts[1])] || null;
  }
  function currentSystem() {
    return makeSystem(Math.round(S.ship.x / CELL), Math.round(S.ship.y / CELL));
  }
  function makeMission(body, kind, reward, sequence) {
    return {
      id: "m" + sequence,
      bodyId: body.id,
      kind,
      reward,
      title:
        kind === "land"
          ? "Deliver to " + body.name
          : kind === "system"
            ? "Reach " + body.system.name
            : "Survey " + body.name,
    };
  }
  function nextOuterSystem(sys) {
    let x = sys.ix,
      y = sys.iy;
    if (Math.abs(x) >= Math.abs(y)) x += x < 0 ? -1 : 1;
    else y += y < 0 ? -1 : 1;
    return makeSystem(x, y);
  }
  function makeReplacementMission() {
    const sys = currentSystem(),
      n = S.missionSerial++,
      tier = sys.tier,
      choice = n % 4;
    let b, kind;
    if (choice === 0) {
      b = nextOuterSystem(sys).star;
      kind = "system";
    } else {
      b = sys.bodies[1 + (n % Math.max(1, sys.bodies.length - 1))];
      kind = choice === 1 ? "survey" : "land";
    }
    return makeMission(
      b,
      kind,
      Math.round(
        (180 +
          tier * 90 +
          (kind === "system" ? 180 : kind === "survey" ? 45 : 75) +
          n * 12) /
          10,
      ) * 10,
      n,
    );
  }
  function startRun() {
    systems = new Map();
    keys = Object.create(null);
    prediction = null;
    manualZoom = 1;
    S = {
      seed: Math.floor(Math.random() * 10000000),
      time: 0,
      credits: 160,
      score: 0,
      completed: 0,
      missionSerial: 4,
      stabilizer: true,
      landed: null,
      landingNormal: -Math.PI / 2,
      throttle: 0,
      rcs: 0,
      alive: true,
      paused: false,
      overlay: "",
      upgrades: { engine: false, tank: false, rcs: false, shield: false },
      referenceId: null,
      targetId: null,
      missionIndex: 0,
      missions: [],
      targetWasAway: false,
      heat: 0,
      flightTipShown: false,
      ship: {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: -Math.PI / 2,
        omega: 0,
        fuel: 100,
        hull: 100,
      },
      lastStepBodies: null,
    };
    const sys = makeSystem(0, 0),
      home = sys.home,
      p = bodyAt(home, 0),
      ship = S.ship;
    ship.x = p.x;
    ship.y = p.y - home.radius - SHIP_R;
    ship.vx = p.vx;
    ship.vy = p.vy;
    S.landed = home.id;
    S.missions = [
      makeMission(sys.moon, "land", 180, 1),
      makeMission(sys.bodies[3], "survey", 260, 2),
      makeMission(nextOuterSystem(sys).star, "system", 450, 3),
    ];
    S.targetId = S.missions[0].bodyId;
    S.targetWasAway = true;
    camera = { x: ship.x, y: ship.y + home.radius * 0.35, scale: 2 };
    $("end-overlay").classList.add("hidden");
    $("hint").classList.remove("hidden");
    $("message").classList.remove("show");
    $("hint-title").textContent = "A little ship. A lot of sky.";
    $("hint-bottom").firstElementChild.textContent = "THROTTLE UP, PILOT";
    $("hint-copy").innerHTML =
      "Hold <kbd>SPACE</kbd> to lift off. Turn with <kbd>←</kbd> <kbd>→</kbd>. Your first delivery is waiting on the moon.";
    if (matchMedia("(pointer:coarse)").matches || W <= 800)
      $("hint-copy").innerHTML =
        "Hold <kbd>THRUST</kbd> to lift off. Turn with the arrow buttons. Your first delivery is waiting on the moon.";
    updateUI();
  }
  function targetBody() {
    return bodyById(S.targetId);
  }
  function activeMission() {
    return S.missions[S.missionIndex] || S.missions[0];
  }
  function setTarget(body, missionIndex = null) {
    if (!body) return;
    S.targetId = body.id;
    S.targetWasAway = true;
    if (missionIndex !== null) S.missionIndex = missionIndex;
    predictionClock = 0;
    updateUI();
    toast("TARGET SET · " + body.name.toUpperCase());
  }
  function cycleMission() {
    S.missionIndex = (S.missionIndex + 1) % S.missions.length;
    setTarget(bodyById(S.missions[S.missionIndex].bodyId));
  }
  function completeMission(index) {
    const m = S.missions[index];
    S.credits += m.reward;
    S.score += m.reward;
    S.completed++;
    if (S.score > best) {
      best = S.score;
      try {
        localStorage.setItem("escapeVBest", String(best));
      } catch (e) {}
    }
    S.missions.splice(index, 1);
    S.missions.push(makeReplacementMission());
    S.missionIndex = Math.min(index, S.missions.length - 1);
    S.targetId = S.missions[S.missionIndex].bodyId;
    S.targetWasAway = true;
    toast("CONTRACT COMPLETE · +" + fmt(m.reward) + " CR");
    beep(660, 0.18);
    updateUI();
  }
  function checkObjectives() {
    const ship = S.ship,
      target = targetBody();
    if (!target) return;
    const p = bodyAt(target, S.time),
      d = length(ship.x - p.x, ship.y - p.y) - target.radius;
    const mission = S.missions[S.missionIndex],
      isMission = mission && mission.bodyId === target.id;
    let reached = false;
    if (isMission)
      reached =
        mission.kind === "land"
          ? S.landed === target.id
          : mission.kind === "system"
            ? d < 700
            : d < 130;
    else
      reached =
        S.landed === target.id ||
        (target.type === "star" && d < 700) ||
        (!S.landed && d < 50);
    if (reached && S.targetWasAway) {
      if (isMission) completeMission(S.missionIndex);
      else {
        S.targetWasAway = false;
        setTarget(bodyById(activeMission().bodyId));
        toast("DESTINATION REACHED · NEXT CONTRACT SET");
      }
    }
  }
  function fuelMax() {
    return S.upgrades.tank ? 160 : 100;
  }
  function enginePower() {
    return S.upgrades.engine ? 25.5 : 18;
  }
  function maxAcceleration() {
    return S.upgrades.rcs ? 4.5 : 3.0;
  }
  function onSurface() {
    return S.landed ? bodyById(S.landed) : null;
  }
  function setLandedPosition(b) {
    const p = bodyAt(b, S.time),
      a = S.landingNormal,
      r = b.radius + SHIP_R;
    S.ship.x = p.x + Math.cos(a) * r;
    S.ship.y = p.y + Math.sin(a) * r;
    S.ship.vx = p.vx;
    S.ship.vy = p.vy;
  }
  function doLaunch(b) {
    // Detach along the local outward normal, inheriting the moving body's velocity on every side.
    const p = bodyAt(b, S.time),
      a = S.landingNormal,
      nx = Math.cos(a),
      ny = Math.sin(a),
      r = b.radius + SHIP_R + 0.16;
    S.ship.x = p.x + nx * r;
    S.ship.y = p.y + ny * r;
    S.ship.vx = p.vx + nx * 0.6;
    S.ship.vy = p.vy + ny * 0.6;
    S.landed = null;
    if (!S.flightTipShown) {
      S.flightTipShown = true;
      $("hint-title").textContent = "Plan the way down.";
      $("hint-copy").innerHTML = mobile()
        ? "Hold <kbd>RETRO</kbd> to point against your motion, then thrust to brake. Touch down below 8.5 m/s, nose away from the ground."
        : "Hold <kbd>↓</kbd> to point against your motion, then thrust to brake. Touch down below 8.5 m/s, nose away from the ground.";
      $("hint-bottom").firstElementChild.textContent =
        "BRAKE EARLY, LAND GENTLY";
    }
  }
  function controlsStep(dt) {
    const sh = S.ship,
      turn = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    let torque = 0;
    if (turn) torque = turn * maxAcceleration();
    else if (keys.prograde || keys.retrograde) {
      const ref =
          bodyById(S.referenceId) || nearestInfo(sh.x, sh.y, S.time).dominant,
        p = bodyAt(ref, S.time);
      const vx = sh.vx - p.vx,
        vy = sh.vy - p.vy;
      if (Math.hypot(vx, vy) > 0.2) {
        const desired = Math.atan2(vy, vx) + (keys.retrograde ? Math.PI : 0);
        torque = clamp(
          angleDiff(desired, sh.angle) * 5 - sh.omega * 4,
          -maxAcceleration(),
          maxAcceleration(),
        );
      } else
        torque = clamp(-sh.omega * 4, -maxAcceleration(), maxAcceleration());
    } else if (S.stabilizer)
      torque = clamp(-sh.omega * 5, -maxAcceleration(), maxAcceleration());
    S.rcs = torque / maxAcceleration();
    sh.omega = clamp(sh.omega + torque * dt, -2.4, 2.4);
    sh.angle += sh.omega * dt;
    if (keys.thrust && sh.fuel > 0)
      S.throttle = Math.min(1, S.throttle + dt * 0.8);
    else S.throttle = 0;
  }
  function collideAt(x, y, vx, vy, t) {
    for (const b of localBodies(x, y)) {
      const p = bodyAt(b, t),
        d = Math.hypot(x - p.x, y - p.y);
      if (d <= b.radius + SHIP_R)
        return { body: b, p, d, vx: vx - p.vx, vy: vy - p.vy };
    }
    return null;
  }
  function coastStep(state, t, dt, thrustX = 0, thrustY = 0) {
    const a = gravity(state.x, state.y, t);
    state.vx += (a.x + thrustX) * dt * 0.5;
    state.vy += (a.y + thrustY) * dt * 0.5;
    state.x += state.vx * dt;
    state.y += state.vy * dt;
    const next = gravity(state.x, state.y, t + dt);
    state.vx += (next.x + thrustX) * dt * 0.5;
    state.vy += (next.y + thrustY) * dt * 0.5;
  }
  function handleCollision(hit) {
    const sh = S.ship,
      b = hit.body,
      p = hit.p,
      nx = (sh.x - p.x) / Math.max(hit.d, 1),
      ny = (sh.y - p.y) / Math.max(hit.d, 1);
    const speed = length(hit.vx, hit.vy),
      upright = Math.abs(angleDiff(sh.angle, Math.atan2(ny, nx))) < 0.95;
    if (b.type === "star") {
      endRun("The ship fell into the light of " + b.name + ".");
      return;
    }
    if (speed <= 8.5 && upright) {
      S.landed = b.id;
      S.landingNormal = Math.atan2(ny, nx);
      sh.omega = 0;
      setLandedPosition(b);
      toast("TOUCHDOWN · " + b.name.toUpperCase() + "   /   ENTER FOR OUTPOST");
      beep(530, 0.15);
      return;
    }
    if (speed > 22) {
      endRun("The ship was lost on impact with " + b.name + ".");
      return;
    }
    const damage = clamp((speed - 5) * 3 + (upright ? 0 : 12), 6, 65);
    sh.hull -= damage;
    if (sh.hull <= 0) {
      endRun("The hull gave way at " + b.name + ".");
      return;
    }
    if (speed < 14) {
      S.landed = b.id;
      S.landingNormal = Math.atan2(ny, nx);
      sh.omega = 0;
      setLandedPosition(b);
      toast("ROUGH LANDING · HULL −" + Math.round(damage) + "%");
    } else {
      sh.x = p.x + nx * (b.radius + SHIP_R + 0.3);
      sh.y = p.y + ny * (b.radius + SHIP_R + 0.3);
      let vn = hit.vx * nx + hit.vy * ny;
      sh.vx = p.vx + hit.vx - nx * vn * 1.3;
      sh.vy = p.vy + hit.vy - ny * vn * 1.3;
      toast("IMPACT · HULL −" + Math.round(damage) + "%");
    }
    beep(130, 0.25);
  }
  function step(dt) {
    if (!S.alive || S.paused || S.overlay) return;
    const sh = S.ship;
    controlsStep(dt);
    const landed = onSurface();
    if (landed) {
      setLandedPosition(landed);
      const outward = Math.cos(angleDiff(sh.angle, S.landingNormal));
      if (
        S.throttle * enginePower() * outward >
        (landed.mu / Math.pow(landed.radius + SHIP_R, 2)) * 1.05
      )
        doLaunch(landed);
    }
    if (S.throttle > 0 && sh.fuel > 0) {
      sh.fuel = Math.max(0, sh.fuel - S.throttle * 1.1 * dt);
      if (sh.fuel <= 0) {
        S.throttle = 0;
        toast("FUEL EXHAUSTED · COAST TO AN OUTPOST");
      }
    }
    if (!S.landed) {
      const power = S.throttle * enginePower();
      coastStep(
        sh,
        S.time,
        dt,
        Math.cos(sh.angle) * power,
        Math.sin(sh.angle) * power,
      );
      const hit = collideAt(sh.x, sh.y, sh.vx, sh.vy, S.time + dt);
      if (hit) handleCollision(hit);
    }
    S.time += dt;
    if (S.landed) setLandedPosition(onSurface());
    const near = nearestInfo(sh.x, sh.y, S.time),
      old = bodyById(S.referenceId);
    if (!old) S.referenceId = near.dominant.id;
    else if (old.id !== near.dominant.id) {
      const p = bodyAt(old, S.time),
        oldG = old.mu / Math.max(1, (sh.x - p.x) ** 2 + (sh.y - p.y) ** 2);
      if (near.strength > oldG * 1.18) {
        S.referenceId = near.dominant.id;
        toast("GRAVITY REFERENCE · " + near.dominant.name.toUpperCase());
      }
    }
    // Heat is a local hazard, independent of ship progression.
    const star = near.nearest.type === "star" ? near.nearest : null;
    S.heat = star ? clamp(1 - near.altitude / 240, 0, 1) : 0;
    if (S.heat > 0 && !S.landed) {
      sh.hull -= S.heat * (S.upgrades.shield ? 0.35 : 2.0) * dt;
      if (sh.hull <= 0) endRun("The hull overheated near " + star.name + ".");
    }
    checkObjectives();
  }
  function severity(speed, upright = true) {
    return speed <= 8.5 && upright ? "SAFE" : speed <= 22 ? "RISKY" : "FATAL";
  }
  function predict() {
    if (S.landed || !S.alive) {
      prediction = null;
      return;
    }
    const ship = S.ship,
      state = { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy };
    const ref = bodyById(S.referenceId),
      refNow = bodyAt(ref, S.time),
      points = [],
      relative = [],
      horizon = 32,
      steps = Math.floor(horizon / DT),
      stride = 10;
    let impact = null,
      closest = { distance: Infinity, time: 0, x: 0, y: 0 },
      target = targetBody(),
      predAngle = ship.angle,
      predOmega = ship.omega;
    for (let i = 0; i <= steps; i++) {
      const t = S.time + i * DT;
      if (i % stride === 0) {
        const rp = bodyAt(ref, t);
        points.push({ x: state.x, y: state.y, t: i * DT });
        relative.push({
          x: refNow.x + state.x - rp.x,
          y: refNow.y + state.y - rp.y,
          t: i * DT,
        });
        if (target) {
          const tp = bodyAt(target, t),
            d = length(state.x - tp.x, state.y - tp.y) - target.radius;
          if (d < closest.distance)
            closest = {
              distance: d,
              time: i * DT,
              x: state.x,
              y: state.y,
              tx: tp.x,
              ty: tp.y,
            };
        }
      }
      if (i === steps) break;
      const torque = S.stabilizer
        ? clamp(-predOmega * 5, -maxAcceleration(), maxAcceleration())
        : 0;
      predOmega = clamp(predOmega + torque * DT, -2.4, 2.4);
      predAngle += predOmega * DT;
      coastStep(state, t, DT);
      const hit = collideAt(state.x, state.y, state.vx, state.vy, t + DT);
      if (hit) {
        const a = Math.atan2(state.y - hit.p.y, state.x - hit.p.x),
          speed = length(hit.vx, hit.vy);
        impact = {
          body: hit.body,
          angle: a,
          time: (i + 1) * DT,
          speed,
          grade:
            hit.body.type === "star"
              ? "FATAL"
              : severity(speed, Math.abs(angleDiff(predAngle, a)) < 0.95),
        };
        points.push({ x: state.x, y: state.y, t: (i + 1) * DT });
        const rp = bodyAt(ref, t + DT);
        relative.push({
          x: refNow.x + state.x - rp.x,
          y: refNow.y + state.y - rp.y,
          t: (i + 1) * DT,
        });
        break;
      }
    }
    prediction = {
      points,
      relative,
      impact,
      closest,
      refId: ref.id,
      at: S.time,
    };
  }
  function endRun(reason) {
    if (!S.alive) return;
    S.alive = false;
    S.throttle = 0;
    keys = Object.create(null);
    $("end-reason").textContent = reason;
    $("end-contracts").textContent = fmt(S.completed);
    $("end-score").textContent = fmt(S.score);
    $("end-best").textContent = fmt(best);
    $("end-overlay").classList.remove("hidden");
    beep(100, 0.5);
  }
  function resize() {
    W = innerWidth;
    H = innerHeight;
    DPR = Math.min(devicePixelRatio || 1, 3);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  function mobile() {
    return W <= 800 || matchMedia("(pointer:coarse)").matches;
  }
  function compactFlight() {
    return mobile() && H <= 550;
  }
  function worldToScreen(x, y) {
    return {
      x: (x - camera.x) * camera.scale + W / 2,
      y: (y - camera.y) * camera.scale + (mobile() ? H * 0.425 : H * 0.51),
    };
  }
  function updateCamera(dt) {
    const sh = S.ship,
      target = targetBody(),
      tp = bodyAt(target, S.time),
      m = mobile();
    let x = sh.x,
      y = sh.y,
      scale;
    const viewW = m ? W - (compactFlight() ? 270 : 48) : W - 470,
      viewH = m ? H - (compactFlight() ? 195 : 355) : H - 255;
    if (keys.system) {
      const sys = currentSystem();
      x = (sys.x + sh.x) * 0.5;
      y = (sys.y + sh.y) * 0.5;
      const span = Math.max(
        1800,
        ...sys.bodies.map(
          (b) =>
            b.orbit +
            (b.parent && b.parent.parent ? b.parent.orbit : 0) +
            b.radius +
            100,
        ),
        Math.abs(sh.x - sys.x) + 300,
        Math.abs(sh.y - sys.y) + 300,
      );
      scale = Math.min(viewW / (span * 2), viewH / (span * 2));
    } else if (S.landed || (prediction?.impact && prediction.impact.time < 5)) {
      const b = S.landed ? onSurface() : prediction.impact.body,
        p = bodyAt(b, S.time);
      x = lerp(sh.x, p.x, 0.37);
      y = lerp(sh.y, p.y, 0.37);
      const span = Math.max(b.radius * 2.8, 130);
      scale = Math.min(viewW / span, viewH / span, 3.1);
    } else {
      x = (sh.x + tp.x) * 0.5;
      y = (sh.y + tp.y) * 0.5;
      const dx = Math.abs(sh.x - tp.x) + Math.max(140, target.radius * 2),
        dy = Math.abs(sh.y - tp.y) + Math.max(140, target.radius * 2);
      scale = Math.min(viewW / dx, viewH / dy, 2.5);
    }
    if (!keys.system && manualZoom > 1) {
      x = sh.x + (x - sh.x) / manualZoom;
      y = sh.y + (y - sh.y) / manualZoom;
    }
    scale = clamp(scale * (keys.system ? 1 : manualZoom), 0.015, 5.5);
    const f = 1 - Math.exp(-dt * 2.7);
    camera.x = lerp(camera.x, x, f);
    camera.y = lerp(camera.y, y, f);
    camera.scale = lerp(camera.scale, scale, f);
    // Keep the player visible even when zooming in on a far-away target.
    const cy = mobile() ? H * 0.425 : H * 0.51,
      marginX = mobile() ? 25 : 55,
      top = mobile() ? (compactFlight() ? 65 : 245) : 105,
      bottom = mobile() ? H - (compactFlight() ? 165 : 240) : H - 120;
    const sx = (sh.x - camera.x) * camera.scale + W / 2,
      sy = (sh.y - camera.y) * camera.scale + cy;
    if (sx < marginX) camera.x = sh.x - (marginX - W / 2) / camera.scale;
    else if (sx > W - marginX)
      camera.x = sh.x - (W - marginX - W / 2) / camera.scale;
    if (sy < top) camera.y = sh.y - (top - cy) / camera.scale;
    else if (sy > bottom) camera.y = sh.y - (bottom - cy) / camera.scale;
  }
  function drawBackground() {
    ctx.fillStyle = "#081215";
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(
      W * 0.49,
      H * 0.43,
      0,
      W * 0.49,
      H * 0.43,
      Math.max(W, H) * 0.66,
    );
    glow.addColorStop(0, "#102424");
    glow.addColorStop(0.55, "#0a191b");
    glow.addColorStop(1, "#060e12");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    const spacing = 84,
      offsetX = (((-camera.x * 0.018) % spacing) + spacing) % spacing,
      offsetY = (((-camera.y * 0.018) % spacing) + spacing) % spacing;
    ctx.strokeStyle = "rgba(170,212,192,.027)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = offsetX; x < W; x += spacing) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = offsetY; y < H; y += spacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();
    for (let i = 0; i < 125; i++) {
      const x =
          (((seeded(i * 17 + 10) * W - camera.x * (0.005 + (i % 3) * 0.004)) %
            W) +
            W) %
          W,
        y =
          (((seeded(i * 29 + 31) * H - camera.y * (0.005 + (i % 3) * 0.004)) %
            H) +
            H) %
          H;
      const r = i % 19 === 0 ? 1.25 : i % 4 === 0 ? 0.8 : 0.45;
      ctx.fillStyle =
        i % 9 === 0 ? "rgba(239,196,146,.6)" : "rgba(190,223,209,.4)";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
      if (i % 31 === 0) {
        ctx.strokeStyle = "rgba(189,219,204,.23)";
        ctx.beginPath();
        ctx.moveTo(x - 4, y);
        ctx.lineTo(x + 4, y);
        ctx.moveTo(x, y - 4);
        ctx.lineTo(x, y + 4);
        ctx.stroke();
      }
    }
  }
  function visible(x, y, r = 0) {
    return x + r > -100 && x - r < W + 100 && y + r > 40 && y - r < H + 100;
  }
  function drawOrbits() {
    for (const sys of around(S.ship.x, S.ship.y)) {
      const center = worldToScreen(sys.x, sys.y);
      if (!visible(center.x, center.y, 1600 * camera.scale)) continue;
      for (const b of sys.bodies) {
        if (!b.parent) continue;
        const pp = bodyAt(b.parent, S.time),
          p = worldToScreen(pp.x, pp.y),
          r = b.orbit * camera.scale;
        if (r > 4000 || r < 5) continue;
        ctx.strokeStyle =
          b.type === "moon"
            ? "rgba(184,214,195,.10)"
            : "rgba(184,214,195,.075)";
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 9]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }
  function drawBody(b) {
    const p = bodyAt(b, S.time),
      s = worldToScreen(p.x, p.y),
      r = b.radius * camera.scale;
    if (!visible(s.x, s.y, r + 90)) return;
    if (b.type === "star") {
      const g = ctx.createRadialGradient(
        s.x,
        s.y,
        r * 0.4,
        s.x,
        s.y,
        Math.max(1, r * 3),
      );
      g.addColorStop(0, "rgba(244,194,132,.38)");
      g.addColorStop(0.4, "rgba(236,159,103,.1)");
      g.addColorStop(1, "rgba(236,159,103,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(1, r * 3), 0, TAU);
      ctx.fill();
    } else if (r > 8) {
      ctx.strokeStyle =
        b.type === "moon" ? "rgba(223,197,164,.13)" : "rgba(163,215,195,.15)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 4, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = "rgba(171,211,193,.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 11, 0, TAU);
      ctx.stroke();
    }
    const grad = ctx.createRadialGradient(
      s.x - r * 0.38,
      s.y - r * 0.45,
      Math.max(0, r * 0.05),
      s.x + r * 0.3,
      s.y + r * 0.3,
      Math.max(1, r * 1.3),
    );
    if (b.type === "star") {
      grad.addColorStop(0, "#ffebba");
      grad.addColorStop(0.55, "#eab87b");
      grad.addColorStop(1, "#ae7059");
    } else {
      grad.addColorStop(0, b.color);
      grad.addColorStop(0.55, b.color);
      grad.addColorStop(1, "#263938");
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(s.x, s.y, Math.max(1, r), 0, TAU);
    ctx.fill();
    if (r > 20 && b.type !== "star") {
      ctx.save();
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, TAU);
      ctx.clip();
      for (let i = 0; i < 17; i++) {
        const bx = (seeded(i * 51 + b.radius * 3) - 0.5) * r * 1.8,
          by = (seeded(i * 97 + b.radius) - 0.5) * r * 1.8,
          br = (0.025 + seeded(i * 37 + b.mu) * 0.09) * r;
        ctx.strokeStyle = "rgba(21,44,42,.12)";
        ctx.lineWidth = Math.max(0.6, r * 0.006);
        ctx.beginPath();
        ctx.ellipse(s.x + bx, s.y + by, br * 1.5, br * 0.65, -0.3, 0, TAU);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(9,24,26,.12)";
      ctx.beginPath();
      ctx.ellipse(
        s.x + r * 0.48,
        s.y + r * 0.38,
        r * 0.8,
        r * 1.15,
        -0.5,
        0,
        TAU,
      );
      ctx.fill();
      ctx.restore();
    }
    if (r > 4) {
      ctx.strokeStyle =
        b.type === "star" ? "rgba(255,226,185,.5)" : "rgba(210,232,215,.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, TAU);
      ctx.stroke();
    }
    if (r > 18 && b.id !== S.targetId) {
      ctx.font = "9px ui-monospace,monospace";
      ctx.fillStyle = "rgba(200,222,207,.7)";
      ctx.fillText(b.name.toUpperCase(), s.x + r + 12, s.y + 2);
      ctx.fillStyle = "rgba(156,182,168,.65)";
      ctx.font = "8px ui-monospace,monospace";
      ctx.fillText(
        "MASS " + (b.mu / 1000).toFixed(1) + "K",
        s.x + r + 12,
        s.y + 15,
      );
    }
  }
  function pathStroke(points, color, dash, width = 1) {
    if (points.length < 2) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const p = worldToScreen(points[i].x, points[i].y);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function drawPrediction() {
    if (!prediction) return;
    pathStroke(prediction.points, "rgba(187,234,204,.7)", [3, 6], 1.3);
    const ref = bodyById(prediction.refId),
      p = bodyAt(ref, S.time),
      near = length(S.ship.x - p.x, S.ship.y - p.y) - ref.radius;
    if (near < 450 && ref.type !== "star")
      pathStroke(prediction.relative, "rgba(121,185,210,.52)", [2, 5], 1);
    for (const point of prediction.points) {
      if (point.t < 1 || Math.abs(point.t % 5) > 0.09) continue;
      const s = worldToScreen(point.x, point.y);
      if (!visible(s.x, s.y)) continue;
      ctx.fillStyle = "#b5d9c0";
      ctx.beginPath();
      ctx.arc(s.x, s.y, 2, 0, TAU);
      ctx.fill();
      ctx.font = "9px ui-monospace,monospace";
      ctx.fillStyle = "rgba(180,216,192,.65)";
      ctx.fillText("+" + Math.round(point.t) + "s", s.x + 6, s.y - 6);
    }
    const cp = prediction.closest;
    if (cp && isFinite(cp.distance) && cp.time > 1 && cp.distance < 1000) {
      const s = worldToScreen(cp.x, cp.y);
      if (visible(s.x, s.y)) {
        ctx.strokeStyle = "rgba(235,191,134,.7)";
        ctx.beginPath();
        ctx.arc(s.x, s.y, 4, 0, TAU);
        ctx.stroke();
        ctx.font = "9px ui-monospace,monospace";
        ctx.fillStyle = "#d8c5a0";
        ctx.fillText(
          "CLOSEST " + distFmt(cp.distance) + " · " + Math.round(cp.time) + "s",
          s.x + 8,
          s.y + 14,
        );
        const ts = worldToScreen(cp.tx, cp.ty);
        ctx.strokeStyle = "rgba(235,191,134,.38)";
        ctx.setLineDash([2, 5]);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(ts.x, ts.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = "rgba(235,191,134,.7)";
        ctx.beginPath();
        ctx.arc(ts.x, ts.y, 5, 0, TAU);
        ctx.stroke();
      }
    }
    if (prediction.impact) {
      const hit = prediction.impact,
        b = hit.body,
        bp = bodyAt(b, S.time),
        s = worldToScreen(
          bp.x + Math.cos(hit.angle) * b.radius,
          bp.y + Math.sin(hit.angle) * b.radius,
        );
      if (visible(s.x, s.y)) {
        ctx.strokeStyle = hit.grade === "SAFE" ? "#a9e0bb" : "#f3a17c";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(s.x - 5, s.y - 5);
        ctx.lineTo(s.x + 5, s.y + 5);
        ctx.moveTo(s.x + 5, s.y - 5);
        ctx.lineTo(s.x - 5, s.y + 5);
        ctx.stroke();
        ctx.font = (mobile() ? "8" : "10") + "px ui-monospace,monospace";
        ctx.fillStyle = hit.grade === "SAFE" ? "#bcebc9" : "#ffb08c";
        const label =
          "IMPACT " +
          hit.time.toFixed(1) +
          "s · " +
          hit.speed.toFixed(1) +
          " m/s · " +
          hit.grade;
        const lw = ctx.measureText(label).width;
        ctx.fillText(label, clamp(s.x + 10, 8, W - lw - 8), s.y - 10);
      }
    }
  }
  function drawShipAt(x, y, size, angle, throttle, rcs) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle + Math.PI / 2);
    const k = size / 12;
    ctx.scale(k, k);
    if (throttle > 0) {
      const len = (10 + Math.random() * 5) * throttle;
      ctx.fillStyle = "rgba(246,158,97,.8)";
      ctx.beginPath();
      ctx.moveTo(-4, 8);
      ctx.lineTo(0, 10 + len);
      ctx.lineTo(4, 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#fbe2ad";
      ctx.beginPath();
      ctx.moveTo(-2.1, 8);
      ctx.lineTo(0, 10 + len * 0.65);
      ctx.lineTo(2.1, 8);
      ctx.closePath();
      ctx.fill();
    }
    if (Math.abs(rcs) > 0.04) {
      const dir = Math.sign(rcs),
        w = 5 + Math.abs(rcs) * 7;
      ctx.fillStyle = "rgba(169,229,226,.85)";
      ctx.beginPath();
      ctx.moveTo(-dir * 3, -6);
      ctx.lineTo(-dir * (3 + w), -5);
      ctx.lineTo(-dir * 3, -3);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(dir * 4, 5);
      ctx.lineTo(dir * (4 + w), 6);
      ctx.lineTo(dir * 4, 8);
      ctx.fill();
    }
    ctx.fillStyle = "#d6e6db";
    ctx.strokeStyle = "#f0f5e9";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(5, 5);
    ctx.lineTo(7, 9);
    ctx.lineTo(2, 8);
    ctx.lineTo(-2, 8);
    ctx.lineTo(-7, 9);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#405c57";
    ctx.beginPath();
    ctx.ellipse(0, -3, 1.8, 3, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#e7ae77";
    ctx.fillRect(-2.5, 6, 5, 2);
    ctx.restore();
  }
  function drawTarget() {
    const b = targetBody(),
      p = bodyAt(b, S.time),
      s = worldToScreen(p.x, p.y),
      r = Math.max(13, b.radius * camera.scale + 12),
      m = mobile();
    const top = m ? (compactFlight() ? 65 : 215) : 105,
      bottom = m ? H - (compactFlight() ? 165 : 235) : H - 130;
    const inside = s.x > 25 && s.x < W - 25 && s.y > top && s.y < bottom;
    const sh = S.ship,
      dx = p.x - sh.x,
      dy = p.y - sh.y,
      d = Math.hypot(dx, dy),
      closing = d ? (dx * (sh.vx - p.vx) + dy * (sh.vy - p.vy)) / d : 0;
    ctx.font = "10px ui-monospace,monospace";
    if (inside) {
      ctx.strokeStyle = "rgba(237,190,136,.85)";
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      const labelX = s.x + r + 150 > W ? s.x - r - 9 : s.x + r + 9;
      ctx.textAlign = labelX < s.x ? "right" : "left";
      ctx.fillStyle = "#efc18d";
      ctx.fillText("◇ " + b.name.toUpperCase(), labelX, s.y - 5);
      ctx.fillStyle = "#bcae93";
      ctx.fillText(
        distFmt(d) +
          " · " +
          (closing >= 0 ? "+" : "") +
          closing.toFixed(1) +
          " m/s",
        labelX,
        s.y + 9,
      );
      ctx.textAlign = "left";
    } else {
      const origin = worldToScreen(sh.x, sh.y),
        vx = s.x - origin.x,
        vy = s.y - origin.y,
        mag = Math.hypot(vx, vy) || 1,
        ux = vx / mag,
        uy = vy / mag;
      const cx = clamp(origin.x, 40, W - 40),
        cy = clamp(origin.y, top + 15, bottom - 15);
      const left = 24,
        right = W - 24;
      let t = Infinity;
      if (ux > 0) t = Math.min(t, (right - cx) / ux);
      if (ux < 0) t = Math.min(t, (left - cx) / ux);
      if (uy > 0) t = Math.min(t, (bottom - cy) / uy);
      if (uy < 0) t = Math.min(t, (top - cy) / uy);
      t = Math.max(0, t);
      const x = cx + ux * t,
        y = cy + uy * t;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(uy, ux));
      ctx.strokeStyle = "#e7bb88";
      ctx.fillStyle = "#e7bb88";
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-4, -5);
      ctx.lineTo(-4, 5);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      ctx.textAlign = ux > 0.25 ? "right" : ux < -0.25 ? "left" : "center";
      const tx = x - ux * 13,
        ty = y - uy * 13;
      ctx.fillStyle = "#e7bb88";
      ctx.fillText(b.name.toUpperCase(), tx, ty - 5);
      ctx.fillStyle = "#b8ae94";
      ctx.font = "9px ui-monospace,monospace";
      ctx.fillText(
        distFmt(d) +
          " · " +
          (closing >= 0 ? "+" : "") +
          closing.toFixed(1) +
          " m/s",
        tx,
        ty + 8,
      );
      ctx.textAlign = "left";
    }
  }
  function drawInset() {
    if (camera.scale >= 1.35) return;
    const m = mobile(),
      size = m ? 100 : 132,
      x = compactFlight() ? W * 0.62 : W - size - (m ? 13 : 38),
      y = compactFlight() ? H - 275 : m ? H - 346 : H - 260;
    ctx.fillStyle = "rgba(9,24,24,.87)";
    ctx.fillRect(x, y, size, size);
    ctx.strokeStyle = "rgba(175,213,195,.25)";
    ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
    ctx.fillStyle = "#88a496";
    ctx.font = (m ? "7" : "8") + "px ui-monospace,monospace";
    ctx.fillText("ATTITUDE / LIVE", x + 9, y + 14);
    const centerX = x + size / 2,
      centerY = y + size / 2 + 5;
    const near = nearestInfo(S.ship.x, S.ship.y, S.time),
      b = near.nearest,
      p = bodyAt(b, S.time),
      dx = p.x - S.ship.x,
      dy = p.y - S.ship.y,
      d = length(dx, dy);
    if (near.altitude < 120) {
      const ax = dx / d,
        ay = dy / d;
      ctx.strokeStyle = "rgba(176,206,184,.5)";
      ctx.beginPath();
      ctx.moveTo(centerX + ax * 27 - ay * 38, centerY + ay * 27 + ax * 38);
      ctx.lineTo(centerX + ax * 27 + ay * 38, centerY + ay * 27 - ax * 38);
      ctx.stroke();
    }
    const ref = bodyById(S.referenceId),
      rp = bodyAt(ref, S.time),
      vx = S.ship.vx - rp.vx,
      vy = S.ship.vy - rp.vy,
      vm = length(vx, vy);
    if (vm > 0.1) {
      ctx.strokeStyle = "#eabc87";
      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.lineTo(centerX + (vx / vm) * 34, centerY + (vy / vm) * 34);
      ctx.stroke();
      ctx.fillStyle = "#eabc87";
      ctx.beginPath();
      ctx.arc(centerX + (vx / vm) * 34, centerY + (vy / vm) * 34, 2.5, 0, TAU);
      ctx.fill();
    }
    drawShipAt(centerX, centerY, 11, S.ship.angle, S.throttle, S.rcs);
    ctx.fillStyle = "#8ca69b";
    ctx.font = "7px ui-monospace,monospace";
    ctx.fillText("○ VELOCITY", x + 9, y + size - 9);
  }
  function render() {
    drawBackground();
    drawOrbits();
    const bodies = localBodies(S.ship.x, S.ship.y, true);
    for (const b of bodies) drawBody(b);
    drawPrediction();
    drawTarget();
    const s = worldToScreen(S.ship.x, S.ship.y);
    drawShipAt(
      s.x,
      s.y,
      clamp(camera.scale * 9, 6, 18),
      S.ship.angle,
      S.throttle,
      S.rcs,
    );
    // Subtle locator brackets keep the ship legible when the universe is zoomed out.
    if (camera.scale < 1) {
      ctx.strokeStyle = "rgba(198,229,208,.65)";
      ctx.beginPath();
      ctx.moveTo(s.x - 11, s.y - 7);
      ctx.lineTo(s.x - 11, s.y - 11);
      ctx.lineTo(s.x - 7, s.y - 11);
      ctx.moveTo(s.x + 11, s.y + 7);
      ctx.lineTo(s.x + 11, s.y + 11);
      ctx.lineTo(s.x + 7, s.y + 11);
      ctx.stroke();
    }
    drawInset();
  }
  function updateUI() {
    const sh = S.ship,
      near = nearestInfo(sh.x, sh.y, S.time),
      n = bodyAt(near.nearest, S.time),
      ref = bodyById(S.referenceId) || near.dominant;
    const refPosition = bodyAt(ref, S.time),
      speed = length(sh.vx - refPosition.vx, sh.vy - refPosition.vy),
      target = targetBody(),
      tp = bodyAt(target, S.time),
      dx = tp.x - sh.x,
      dy = tp.y - sh.y,
      d = length(dx, dy),
      closing = d ? (dx * (sh.vx - tp.vx) + dy * (sh.vy - tp.vy)) / d : 0;
    const mission = activeMission(),
      mb = bodyById(mission.bodyId),
      mp = bodyAt(mb, S.time),
      md = length(mp.x - sh.x, mp.y - sh.y);
    $("speed").textContent = speed.toFixed(1);
    $("altitude").innerHTML =
      Math.max(0, Math.round(near.altitude - SHIP_R)) + " <em>m</em>";
    $("nearest").textContent = near.nearest.name;
    $("reference").textContent = ref.name;
    const rp = bodyAt(ref, S.time),
      rx = sh.x - rp.x,
      ry = sh.y - rp.y,
      rr = Math.max(1, length(rx, ry)),
      radial = ((sh.vx - rp.vx) * rx + (sh.vy - rp.vy) * ry) / rr;
    $("radial").textContent =
      (radial >= 0 ? "+" : "") + radial.toFixed(1) + " m/s";
    $("circular").textContent = Math.sqrt(ref.mu / rr).toFixed(1) + " m/s";
    $("stabilizer").textContent = S.stabilizer ? "ON" : "OFF";
    $("touch-stab").textContent = "STAB · " + (S.stabilizer ? "ON" : "OFF");
    $("target-name").textContent = target.name;
    $("target-distance").textContent = distFmt(d);
    $("target-closing").textContent =
      (closing >= 0 ? "+" : "") + closing.toFixed(1) + " m/s";
    $("target-description").textContent =
      target.type === "star"
        ? "System arrival point · heat rises near the star."
        : (target.station ? "Outpost services available. " : "Uninhabited. ") +
          "Mass " +
          (target.mu / 1000).toFixed(1) +
          "k.";
    $("objective-title").textContent = mission.title + " · " + distFmt(md);
    $("objective-reward").textContent = "+" + fmt(mission.reward) + " CR";
    $("mission-number").textContent =
      "/ " + String(S.completed + 1).padStart(2, "0");
    const fuel = (sh.fuel / fuelMax()) * 100;
    $("fuel-value").innerHTML = Math.ceil(fuel) + "<span>%</span>";
    $("hull-value").innerHTML =
      Math.max(0, Math.ceil(sh.hull)) + "<span>%</span>";
    $("engine-value").innerHTML =
      Math.round(S.throttle * 100) + "<span>%</span>";
    $("fuel-bar").style.width = clamp(fuel, 0, 100) + "%";
    $("hull-bar").style.width = clamp(sh.hull, 0, 100) + "%";
    $("engine-bar").style.width = S.throttle * 100 + "%";
    $("credits").textContent = fmt(S.credits);
    $("score").textContent = fmt(S.score);
    $("best").textContent = fmt(best);
    $("system-name").textContent =
      currentSystem().name.toUpperCase() + " SYSTEM";
    $("warp-label").textContent = "WARP " + (keys.warp ? "3×" : "1×");
    $("zoom-label").textContent = "ZOOM " + manualZoom.toFixed(1) + "×";
    $("center-label-text").textContent = S.landed
      ? onSurface().name.toUpperCase() + " · SURFACE"
      : ref.name.toUpperCase() + " · GRAVITY REFERENCE";
    const alert = $("impact-alert");
    if (prediction?.impact && prediction.impact.time < 6) {
      const h = prediction.impact;
      alert.style.display = "block";
      alert.textContent =
        (h.grade === "SAFE" ? "TOUCHDOWN" : "IMPACT WARNING") +
        " · " +
        h.time.toFixed(1) +
        "s / " +
        h.speed.toFixed(1) +
        " m/s / " +
        h.grade;
    } else if (S.heat > 0.1) {
      alert.style.display = "block";
      alert.textContent = "STELLAR HEAT · HULL TEMPERATURE RISING";
    } else alert.style.display = "none";
    $("sound-button").textContent = "SOUND: " + (soundOn ? "ON" : "OFF");
  }
  function toast(text) {
    $("message").textContent = text;
    $("message").classList.add("show");
    messageTimer = 3.7;
  }
  function openOverlay(which) {
    if (!S.alive) return;
    keys = Object.create(null);
    S.throttle = 0;
    S.overlay = which;
    $(which + "-overlay").classList.remove("hidden");
    if (which === "map") {
      populateMap();
      drawMap();
    }
    if (which === "station") populateStation();
    const buttons = menuButtons();
    if (buttons.length)
      buttons[which === "pause" ? buttons.length - 1 : 0].focus();
    updateAudio();
  }
  // The same arrows and Enter used in flight also operate every modal.
  function menuButtons() {
    if (S.overlay === "map")
      return [
        ...document.querySelectorAll("#destination-list button:not(:disabled)"),
      ];
    if (S.overlay === "station")
      return [
        ...document.querySelectorAll("#station-list button:not(:disabled)"),
        document.querySelector("#station-overlay .action-button"),
      ];
    if (S.overlay === "pause")
      return [
        $("sound-button"),
        document.querySelector("#pause-overlay .action-button"),
      ];
    return [];
  }
  function moveMenuFocus(delta) {
    const buttons = menuButtons();
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement);
    const next =
      index < 0 ? 0 : (index + delta + buttons.length) % buttons.length;
    buttons[next].focus();
    buttons[next].scrollIntoView({ block: "nearest" });
  }
  function closeOverlay() {
    if (!S.overlay) return;
    $(S.overlay + "-overlay").classList.add("hidden");
    S.overlay = "";
    keys = Object.create(null);
    updateUI();
  }
  function toggleMap() {
    if (S.overlay === "map") closeOverlay();
    else if (!S.overlay) openOverlay("map");
  }
  function togglePause() {
    if (S.overlay) closeOverlay();
    else openOverlay("pause");
  }
  function toggleStabilizer() {
    S.stabilizer = !S.stabilizer;
    toast("STABILIZER " + (S.stabilizer ? "ON" : "OFF"));
    updateUI();
  }
  function openStation() {
    if (S.overlay === "station") {
      closeOverlay();
      return;
    }
    if (S.overlay) return;
    const b = onSurface();
    if (!b) {
      toast("LAND ON A BODY TO OPEN AN OUTPOST");
      return;
    }
    if (!b.station) {
      toast("NO OUTPOST ON THIS BODY");
      return;
    }
    openOverlay("station");
  }
  function populateMap() {
    const list = $("destination-list");
    list.innerHTML = "";
    function row(body, title, detail, missionIndex = null) {
      const p = bodyAt(body, S.time),
        distance = length(S.ship.x - p.x, S.ship.y - p.y),
        el = document.createElement("button");
      el.className = "destination" + (body.id === S.targetId ? " active" : "");
      const icon = document.createElement("span");
      icon.className = "dest-icon";
      icon.textContent = missionIndex === null ? "○" : "✦";
      const main = document.createElement("span");
      main.className = "dest-main";
      const b = document.createElement("b");
      b.textContent = title;
      const small = document.createElement("small");
      small.textContent = detail;
      main.append(b, small);
      const dis = document.createElement("span");
      dis.className = "dest-distance";
      dis.textContent = distFmt(distance);
      el.append(icon, main, dis);
      el.onclick = () => {
        setTarget(body, missionIndex);
        closeOverlay();
      };
      list.append(el);
    }
    S.missions.forEach((mission, i) => {
      const b = bodyById(mission.bodyId);
      row(
        b,
        mission.title,
        (mission.kind === "land"
          ? "LAND & DELIVER"
          : mission.kind === "survey"
            ? "CLOSE FLYBY"
            : "ENTER SYSTEM") +
          " · " +
          fmt(mission.reward) +
          " CR",
        i,
      );
    });
    const sys = currentSystem();
    for (const b of sys.bodies)
      row(
        b,
        b.name.toUpperCase(),
        (b.type === "star"
          ? "STAR · HEAT HAZARD"
          : (b.station ? "OUTPOST · FUEL / REPAIR" : "NO OUTPOST") +
            (b.upgrades ? " / UPGRADES" : "")) +
          " · MASS " +
          (b.mu / 1000).toFixed(1) +
          "K",
      );
    const next = nextOuterSystem(sys);
    row(
      next.star,
      next.name.toUpperCase() + " SYSTEM",
      "NEXT SYSTEM · MORE DISTANT, HIGHER REWARDS",
    );
  }
  function drawMap() {
    if (S.overlay !== "map") return;
    const rect = mapCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    mapCanvas.width = rect.width * dpr;
    mapCanvas.height = rect.height * dpr;
    mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = rect.width,
      h = rect.height,
      sys = currentSystem(),
      scale = Math.min(w, h) / 3100,
      cx = w / 2,
      cy = h / 2;
    mapCtx.fillStyle = "#0a1718";
    mapCtx.fillRect(0, 0, w, h);
    for (let i = 0; i < 50; i++) {
      mapCtx.fillStyle = "rgba(182,219,196,.22)";
      mapCtx.fillRect(seeded(i * 7 + 1) * w, seeded(i * 13 + 3) * h, 1, 1);
    }
    for (const b of sys.bodies) {
      if (b.parent) {
        const pp = bodyAt(b.parent, S.time);
        mapCtx.strokeStyle = "rgba(176,216,191,.16)";
        mapCtx.setLineDash([2, 5]);
        mapCtx.beginPath();
        mapCtx.arc(
          cx + (pp.x - sys.x) * scale,
          cy + (pp.y - sys.y) * scale,
          b.orbit * scale,
          0,
          TAU,
        );
        mapCtx.stroke();
        mapCtx.setLineDash([]);
      }
    }
    for (const b of sys.bodies) {
      const p = bodyAt(b, S.time),
        x = cx + (p.x - sys.x) * scale,
        y = cy + (p.y - sys.y) * scale;
      mapCtx.fillStyle = b.color;
      mapCtx.beginPath();
      mapCtx.arc(x, y, Math.max(3, b.radius * scale), 0, TAU);
      mapCtx.fill();
      mapCtx.fillStyle = "#9cb5a4";
      mapCtx.font = "9px ui-monospace,monospace";
      mapCtx.fillText(b.name.toUpperCase(), x + 7, y - 7);
      if (b.id === S.targetId) {
        mapCtx.strokeStyle = "#efc18d";
        mapCtx.beginPath();
        mapCtx.arc(x, y, Math.max(8, b.radius * scale + 5), 0, TAU);
        mapCtx.stroke();
      }
    }
    // External contracts remain visible as directional markers on the local atlas.
    const external = new Map();
    for (const mission of S.missions) {
      const body = bodyById(mission.bodyId);
      if (body.system !== sys)
        external.set(body.system.ix + "," + body.system.iy, body.system);
    }
    const outward = nextOuterSystem(sys);
    external.set(outward.ix + "," + outward.iy, outward);
    for (const destination of external.values()) {
      const dx = destination.x - sys.x,
        dy = destination.y - sys.y;
      const edge = Math.min(
        (w / 2 - 16) / Math.max(Math.abs(dx), 0.001),
        (h / 2 - 35) / Math.max(Math.abs(dy), 0.001),
      );
      const x = cx + dx * edge,
        y = cy + dy * edge,
        angle = Math.atan2(dy, dx);
      mapCtx.save();
      mapCtx.translate(x, y);
      mapCtx.rotate(angle);
      mapCtx.strokeStyle = "#efc18d";
      mapCtx.beginPath();
      mapCtx.moveTo(6, 0);
      mapCtx.lineTo(-3, -4);
      mapCtx.lineTo(-3, 4);
      mapCtx.closePath();
      mapCtx.stroke();
      mapCtx.restore();
      mapCtx.textAlign = dx >= 0 ? "right" : "left";
      mapCtx.font = "8px ui-monospace,monospace";
      mapCtx.fillStyle = "#efc18d";
      mapCtx.fillText(
        destination.name.toUpperCase(),
        x - Math.sign(dx || 1) * 10,
        y - 7,
      );
      mapCtx.textAlign = "left";
    }
    const sx = cx + (S.ship.x - sys.x) * scale,
      sy = cy + (S.ship.y - sys.y) * scale;
    mapCtx.fillStyle = "#c9edcf";
    mapCtx.beginPath();
    mapCtx.moveTo(sx, sy - 6);
    mapCtx.lineTo(sx + 4, sy + 4);
    mapCtx.lineTo(sx - 4, sy + 4);
    mapCtx.fill();
  }
  const upgradeDefs = [
    {
      key: "engine",
      name: "Peregrine engine",
      desc: "40% more thrust. Escape heavier worlds.",
      cost: 250,
    },
    {
      key: "tank",
      name: "Long-range tank",
      desc: "Fuel capacity rises from 100 to 160 units.",
      cost: 220,
    },
    {
      key: "rcs",
      name: "Precision RCS",
      desc: "50% more turning authority for quick burns.",
      cost: 160,
    },
    {
      key: "shield",
      name: "Thermal plating",
      desc: "Reduces stellar heat damage by 82%.",
      cost: 260,
    },
  ];
  function populateStation() {
    const body = onSurface();
    if (!body) {
      closeOverlay();
      return;
    }
    $("station-title").innerHTML = body.name + " <i>outpost.</i>";
    $("station-intro").textContent = body.upgrades
      ? "A little maintenance goes a long way out here."
      : "A small service stop. Fuel and repairs are available here.";
    $("station-credits").textContent = fmt(S.credits) + " CR";
    const list = $("station-list");
    list.innerHTML = "";
    function item(name, desc, buttons) {
      const row = document.createElement("div");
      row.className = "station-item";
      const copy = document.createElement("div"),
        title = document.createElement("strong"),
        small = document.createElement("small");
      title.textContent = name;
      small.textContent = desc;
      copy.append(title, small);
      const acts = document.createElement("div");
      acts.className = "item-actions";
      for (const conf of buttons) {
        const b = document.createElement("button");
        b.className = "small-button";
        b.textContent = conf.label;
        b.disabled = conf.disabled;
        b.onclick = conf.click;
        acts.append(b);
      }
      row.append(copy, acts);
      list.append(row);
    }
    const fuelAdd = Math.min(25, fuelMax() - S.ship.fuel),
      fuelCost = Math.ceil(fuelAdd * 1.6),
      hullAdd = Math.min(25, 100 - S.ship.hull),
      hullCost = Math.ceil(hullAdd * 2);
    item(
      "Propellant",
      "Add up to 25 units · " + Math.round(S.ship.fuel) + " / " + fuelMax(),
      [
        {
          label: "+" + Math.ceil(fuelAdd) + " · " + fuelCost + " CR",
          disabled: fuelAdd < 0.1 || S.credits < fuelCost,
          click: () => {
            S.credits -= fuelCost;
            S.ship.fuel += fuelAdd;
            populateStation();
            updateUI();
            beep(500, 0.08);
          },
        },
      ],
    );
    item(
      "Hull repairs",
      "Restore up to 25 hull points · " + Math.ceil(S.ship.hull) + " / 100",
      [
        {
          label: "+" + Math.ceil(hullAdd) + " · " + hullCost + " CR",
          disabled: hullAdd < 0.1 || S.credits < hullCost,
          click: () => {
            S.credits -= hullCost;
            S.ship.hull += hullAdd;
            populateStation();
            updateUI();
            beep(500, 0.08);
          },
        },
      ],
    );
    for (const u of upgradeDefs) {
      if (!body.upgrades && !S.upgrades[u.key]) continue;
      const own = S.upgrades[u.key];
      item(u.name, u.desc, [
        {
          label: own
            ? "SELL · " + Math.floor(u.cost / 2) + " CR"
            : "BUY · " + u.cost + " CR",
          disabled: !own && S.credits < u.cost,
          click: () => {
            if (own) {
              S.credits += Math.floor(u.cost / 2);
              S.upgrades[u.key] = false;
              if (u.key === "tank") S.ship.fuel = Math.min(S.ship.fuel, 100);
            } else {
              S.credits -= u.cost;
              S.upgrades[u.key] = true;
              if (u.key === "tank") S.ship.fuel += 30;
            }
            populateStation();
            updateUI();
            beep(600, 0.1);
          },
        },
      ]);
    }
  }
  function makeAudio() {
    if (!soundOn) return;
    if (!audioCtx) {
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        engineOsc = audioCtx.createOscillator();
        engineGain = audioCtx.createGain();
        engineOsc.type = "sawtooth";
        engineOsc.frequency.value = 55;
        engineGain.gain.value = 0;
        engineOsc.connect(engineGain).connect(audioCtx.destination);
        engineOsc.start();
      } catch (e) {
        return;
      }
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
  }
  function updateAudio() {
    if (!audioCtx || !engineGain) return;
    const on = soundOn && !S.overlay && S.alive ? S.throttle : 0;
    engineGain.gain.setTargetAtTime(on * 0.025, audioCtx.currentTime, 0.08);
    engineOsc.frequency.setTargetAtTime(
      45 + on * 35,
      audioCtx.currentTime,
      0.08,
    );
  }
  function beep(frequency, duration) {
    if (!soundOn || !audioCtx) return;
    try {
      const osc = audioCtx.createOscillator(),
        gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = frequency;
      gain.gain.value = 0.035;
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        audioCtx.currentTime + duration,
      );
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch (e) {}
  }
  function setSound() {
    soundOn = !soundOn;
    try {
      localStorage.setItem("escapeVSound", soundOn ? "on" : "off");
    } catch (e) {}
    if (soundOn) makeAudio();
    updateAudio();
    updateUI();
  }
  function handleTap(action) {
    makeAudio();
    if (action === "map") toggleMap();
    else if (action === "next" && !S.overlay) cycleMission();
    else if (action === "stabilize" && !S.overlay) toggleStabilizer();
    else if (action === "station") openStation();
    else if (action === "pause") togglePause();
  }
  function installInputs() {
    const keymap = {
      ArrowLeft: "left",
      ArrowRight: "right",
      ArrowUp: "prograde",
      ArrowDown: "retrograde",
      Space: "thrust",
      KeyW: "warp",
      KeyV: "system",
      Minus: "zoomOut",
      Equal: "zoomIn",
      NumpadSubtract: "zoomOut",
      NumpadAdd: "zoomIn",
    };
    window.addEventListener("keydown", (e) => {
      if (!S.alive) {
        // Standard focus navigation activates the button; there is no restart hotkey.
        if (e.code === "Tab") {
          e.preventDefault();
          $("new-run").focus();
        }
        return;
      }
      if (
        keymap[e.code] ||
        ["KeyT", "KeyS", "Tab", "Escape", "Enter"].includes(e.code)
      )
        e.preventDefault();
      makeAudio();
      if (S.overlay) {
        if (e.code === "Escape" || (e.code === "KeyT" && S.overlay === "map")) {
          if (!e.repeat) closeOverlay();
        } else if (["ArrowDown", "ArrowRight"].includes(e.code))
          moveMenuFocus(1);
        else if (["ArrowUp", "ArrowLeft"].includes(e.code)) moveMenuFocus(-1);
        else if (e.code === "Enter" && !e.repeat) {
          const buttons = menuButtons();
          if (buttons.includes(document.activeElement))
            document.activeElement.click();
          else if (buttons.length) buttons[0].focus();
        } else if (e.code === "Tab" && !e.repeat && S.overlay !== "pause") {
          cycleMission();
          if (S.overlay === "map") {
            populateMap();
            drawMap();
            moveMenuFocus(0);
          }
        }
        return;
      }
      if (keymap[e.code]) {
        keys[keymap[e.code]] = true;
        return;
      }
      if (e.repeat) return;
      if (e.code === "Escape") togglePause();
      else if (e.code === "KeyT") toggleMap();
      else if (e.code === "KeyS") toggleStabilizer();
      else if (e.code === "Tab") cycleMission();
      else if (e.code === "Enter") openStation();
    });
    window.addEventListener("keyup", (e) => {
      if (keymap[e.code]) {
        e.preventDefault();
        keys[keymap[e.code]] = false;
      }
    });
    window.addEventListener("blur", () => {
      keys = Object.create(null);
      S.throttle = 0;
      updateAudio();
    });
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        manualZoom = clamp(manualZoom * Math.exp(-e.deltaY * 0.001), 0.02, 100);
      },
      { passive: false },
    );
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        canvas.setPointerCapture(e.pointerId);
        if (pointers.size === 2) {
          const p = [...pointers.values()];
          pinchDistance = length(p[0].x - p[1].x, p[0].y - p[1].y);
        }
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const p = [...pointers.values()],
          d = length(p[0].x - p[1].x, p[0].y - p[1].y);
        if (pinchDistance > 0)
          manualZoom = clamp((manualZoom * d) / pinchDistance, 0.02, 100);
        pinchDistance = d;
      }
    });
    const endPointer = (e) => {
      pointers.delete(e.pointerId);
      pinchDistance = 0;
    };
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
    document.querySelectorAll("[data-hold]").forEach((button) => {
      const key = button.dataset.hold;
      let activePointer = null;
      button.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        makeAudio();
        if (S.overlay) return;
        activePointer = e.pointerId;
        try {
          button.setPointerCapture(e.pointerId);
        } catch (ignore) {}
        keys[key] = true;
        button.classList.add("active");
      });
      const release = (e) => {
        if (e.pointerId !== activePointer) return;
        keys[key] = false;
        activePointer = null;
        button.classList.remove("active");
      };
      button.addEventListener("pointerup", release);
      button.addEventListener("pointercancel", release);
      button.addEventListener("lostpointercapture", release);
    });
    document
      .querySelectorAll("[data-tap]")
      .forEach((b) =>
        b.addEventListener("click", () => handleTap(b.dataset.tap)),
      );
    document
      .querySelectorAll("[data-close]")
      .forEach((b) => b.addEventListener("click", closeOverlay));
    $("map-button").onclick = toggleMap;
    $("pause-button").onclick = togglePause;
    $("close-hint").onclick = () => $("hint").classList.add("hidden");
    $("sound-button").onclick = setSound;
    $("new-run").onclick = () => {
      startRun();
      makeAudio();
    };
  }
  function frame(now) {
    const realDt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    if (S.alive && !S.overlay) {
      if (keys.zoomOut)
        manualZoom = clamp(manualZoom * Math.exp(-realDt * 1.1), 0.02, 100);
      if (keys.zoomIn)
        manualZoom = clamp(manualZoom * Math.exp(realDt * 1.1), 0.02, 100);
      accumulator += realDt * (keys.warp ? 3 : 1);
      let safety = 0;
      while (accumulator >= DT && safety++ < 24) {
        step(DT);
        accumulator -= DT;
      }
      if (safety >= 24) accumulator = 0;
      predictionClock -= realDt;
      if (predictionClock <= 0) {
        predict();
        predictionClock = 0.38;
      }
    } else accumulator = 0;
    if (messageTimer > 0) {
      messageTimer -= realDt;
      if (messageTimer <= 0) $("message").classList.remove("show");
    }
    updateCamera(realDt);
    render();
    updateAudio();
    uiClock -= realDt;
    if (uiClock <= 0) {
      updateUI();
      uiClock = 0.12;
    }
    mapClock -= realDt;
    if (S.overlay === "map" && mapClock <= 0) {
      drawMap();
      mapClock = 0.4;
    }
    requestAnimationFrame(frame);
  }
  resize();
  window.addEventListener("resize", resize);
  installInputs();
  startRun();
  requestAnimationFrame(frame);
  // Exposed for repeatable flight-model and browser smoke tests.
  window.__escapeV = {
    get state() {
      return S;
    },
    bodyAt,
    makeSystem,
    step,
    predict,
    coastStep,
    doLaunch,
    setLandedPosition,
    nearestInfo,
    collideAt,
    startRun,
    setTarget,
    setControl(name, value) {
      keys[name] = value;
    },
    get prediction() {
      return prediction;
    },
  };
})();
