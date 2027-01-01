import { Universe } from "./universe.js";
import {
  PHYSICS_STEP,
  BASE,
  advanceShip,
  predictPath,
  gravityAt,
  syncLanded,
  landingClass,
} from "./physics.js";
import { RNG, clamp, lerp, hashString } from "./util.js";

export const UPGRADES = {
  engine: {
    name: "Vector engine",
    icon: "ENGINE",
    description: "Higher acceleration; escapes strong gravity.",
    costs: [180, 420, 780],
    values: [19, 23, 27, 32],
    unit: "km/s²",
  },
  tank: {
    name: "Cryo tanks",
    icon: "TANK",
    description: "More range and room for mistakes.",
    costs: [140, 330, 640],
    values: [100, 145, 205, 280],
    unit: "kg",
  },
  hull: {
    name: "Ablative hull",
    icon: "HULL",
    description: "More hull and gentler safe-landing limits.",
    costs: [170, 390, 710],
    values: [100, 135, 175, 225],
    unit: "integrity",
  },
  rcs: {
    name: "RCS gyros",
    icon: "RCS",
    description: "Quicker attitude response. Same honest physics.",
    costs: [150, 360],
    values: [3.5, 4.5, 5.6],
    unit: "rad/s²",
  },
  nav: {
    name: "Deep forecast",
    icon: "NAV",
    description: "Longer exact ship and encounter prediction.",
    costs: [210, 480],
    values: [75, 105, 140],
    unit: "s",
  },
  shield: {
    name: "Thermal weave",
    icon: "SHIELD",
    description: "Reduces stellar heat and ring damage.",
    costs: [260, 620],
    values: [0, 0.55, 0.82],
    unit: "resist",
  },
};

export class Game {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.best = Number(localStorage.getItem("escapeV.best") || 0);
    this.sound = localStorage.getItem("escapeV.sound") !== "off";
    this.viewWidth = 1280;
    this.viewHeight = 720;
    this.startNew(false);
  }

  startNew(active = true, seed = undefined) {
    const random = new Uint32Array(1);
    if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(random);
    this.seed = seed === undefined ? random[0] || Date.now() >>> 0 : seed >>> 0;
    this.contentRng = new RNG(this.seed ^ 0xab34ef91);
    this.hazardRng = new RNG(this.seed ^ 0x71c90a2d);
    this.universe = new Universe(this.seed);
    this.time = 0;
    this.accumulator = 0;
    this.started = active;
    this.over = false;
    this.modal = active ? null : "title";
    this.money = 110;
    this.earned = 0;
    this.stage = 0;
    this.landings = 0;
    this.systemsVisited = new Set([0]);
    this.upgrades = { engine: 0, tank: 0, hull: 0, rcs: 0, nav: 0, shield: 0 };
    const home = this.universe.body("s0-p0");
    this.ship = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      angle: -Math.PI / 2,
      omega: 0,
      rcs: 0,
      rcsPower: 0,
      power: 0,
      fuel: BASE.fuel,
      hull: BASE.hull,
      landed: home.id,
      groundAngle: -Math.PI / 2,
      stabilizer: true,
      turnRelease: 0,
      thrust: BASE.thrust,
      torque: BASE.torque,
      burnRate: BASE.burnRate,
      launchBody: null,
      launchGuard: 0,
      heat: 0,
      ringClock: 0,
    };
    syncLanded(this.ship, this.universe, this.time);
    this.contracts = [];
    this.missionIndex = 0;
    this.placeTarget = null;
    this.generateContracts(true);
    this.prediction = null;
    this.predictionClock = 0;
    this.gravity = gravityAt(this.universe, this.ship, 0);
    this.camera = {
      x: this.ship.x,
      y: this.ship.y,
      zoom: 3.3,
      bias: 1,
      systemView: false,
    };
    this.viewport = { x: this.ship.x, y: this.ship.y, zoom: 3.3 };
    this.notice = null;
    this.radioSeen = false;
    this.strandedTime = 0;
    this.rescueOffered = false;
    this.heatWarning = false;
    this.lastDamage = 0;
    this.elapsedReal = 0;
    this.refreshPrediction();
    this.onEvent("newrun");
  }

  begin() {
    this.started = true;
    this.modal = null;
    this.notify("Hold SPACE to lift off. Mote is waiting.", "info", 7);
    this.onEvent("begin");
  }

  get score() {
    return this.earned;
  }
  get maxFuel() {
    return UPGRADES.tank.values[this.upgrades.tank];
  }
  get maxHull() {
    return UPGRADES.hull.values[this.upgrades.hull];
  }
  get safeLanding() {
    return BASE.safeLanding + this.upgrades.hull * 0.9;
  }
  get forecastHorizon() {
    return UPGRADES.nav.values[this.upgrades.nav];
  }
  get mission() {
    return this.placeTarget ? null : this.contracts[this.missionIndex];
  }
  get targetId() {
    return this.placeTarget || this.contracts[this.missionIndex]?.bodyId;
  }
  get targetBody() {
    return this.universe.body(this.targetId);
  }

  targetState(time = this.time) {
    const body = this.targetBody;
    return body
      ? this.universe
          .sampleSystem(this.universe.systems[body.system], time)
          .get(body.id)
      : null;
  }

  bodyState(id, time = this.time) {
    const body = this.universe.body(id);
    return body
      ? this.universe
          .sampleSystem(this.universe.systems[body.system], time)
          .get(id)
      : null;
  }

  notify(text, type = "info", duration = 4) {
    this.notice = { text, type, until: performance.now() / 1000 + duration };
    this.onEvent("notice", { type });
  }

  generateContracts(initial = false) {
    if (initial) {
      this.contracts = [
        {
          id: "m0",
          bodyId: "s0-p0m0",
          type: "LAND",
          title: "A Small First Step",
          reward: 95,
          detail: "Land at the Mote relay",
          scan: 0,
        },
        {
          id: "m1",
          bodyId: "s0-p1",
          type: "SURVEY",
          title: "Red Horizon",
          reward: 150,
          detail: "Hold a close scan orbit for 3 s",
          scan: 0,
        },
        {
          id: "m2",
          bodyId: "s0-p2",
          type: "LAND",
          title: "Across the Ring",
          reward: 220,
          detail: "Land at Iona field depot",
          scan: 0,
        },
      ];
      this.missionIndex = 0;
      this.placeTarget = null;
      return;
    }
    this.universe.ensureThrough(Math.min(2 + Math.floor(this.stage / 2), 1000));
    const bodies = [...this.universe.bodies.values()].filter(
      (b) =>
        b.kind !== "star" &&
        b.id !== this.ship.landed &&
        b.system <= 2 + Math.floor(this.stage / 2),
    );
    const positioned = bodies
      .map((body) => {
        const p = this.bodyState(body.id);
        const d = Math.hypot(p.x - this.ship.x, p.y - this.ship.y);
        return {
          body,
          d,
          key: d - body.system * 28 + this.contentRng.range(-65, 65),
        };
      })
      .sort((a, b) => a.key - b.key);
    const used = new Set();
    this.contracts = [];
    for (let slot = 0; slot < 3; slot++) {
      const desired = Math.min(
        positioned.length - 1,
        Math.min(
          2 + this.stage + slot * 3,
          Math.floor(positioned.length * (0.1 + slot * 0.19)),
        ),
      );
      let pick = positioned[desired];
      for (let n = 0; n < positioned.length; n++) {
        const candidate = positioned[(desired + n) % positioned.length];
        if (!used.has(candidate.body.id)) {
          pick = candidate;
          break;
        }
      }
      used.add(pick.body.id);
      const type = (this.stage + slot) % 3 === 1 ? "SURVEY" : "LAND";
      const body = pick.body;
      const tier = this.universe.systems[body.system].tier;
      const reward =
        Math.round(
          (55 +
            pick.d * 0.18 +
            tier * 35 +
            this.stage * 9 +
            (type === "LAND" ? 25 : 0)) /
            5,
        ) * 5;
      const verbs =
        type === "LAND"
          ? [
              "Special Delivery",
              "The Quiet Shore",
              "A Light Left On",
              "Parts & Promises",
              "Ground Truth",
            ]
          : [
              "Orbit & Answer",
              "The Listening Post",
              "Three Second Sky",
              "A Close Reading",
              "Gravity Survey",
            ];
      this.contracts.push({
        id: `m${this.stage}-${slot}`,
        bodyId: body.id,
        type,
        title: verbs[(this.stage + slot) % verbs.length],
        reward,
        detail:
          type === "LAND"
            ? `Land on ${body.name}`
            : `Scan ${body.name} at close altitude for 3 s`,
        scan: 0,
      });
    }
    this.missionIndex = 0;
    this.placeTarget = null;
  }

  nextTarget() {
    this.placeTarget = null;
    this.missionIndex = (this.missionIndex + 1) % this.contracts.length;
    this.notify(
      `COURSE · ${this.contracts[this.missionIndex].bodyId ? this.targetBody.name : ""}`,
      "info",
      2,
    );
    this.refreshPrediction();
  }

  selectMission(index) {
    if (!this.contracts[index]) return;
    this.placeTarget = null;
    this.missionIndex = index;
    this.modal = null;
    this.notify(`COURSE SET · ${this.targetBody.name}`, "info", 2.5);
    this.onEvent("select");
    this.refreshPrediction();
  }

  selectPlace(id) {
    if (!this.universe.body(id)) return;
    this.placeTarget = id;
    this.modal = null;
    this.notify(`FREE COURSE · ${this.targetBody.name}`, "info", 2.5);
    this.onEvent("select");
    this.refreshPrediction();
  }

  completeMission() {
    const mission = this.mission;
    if (!mission) return;
    this.money += mission.reward;
    this.earned += mission.reward;
    this.stage++;
    this.notify(
      `CONTRACT COMPLETE  +${mission.reward} cr · New objective received`,
      "success",
      6,
    );
    this.onEvent("reward");
    this.generateContracts();
    this.refreshPrediction();
  }

  resolveImpact(impact) {
    const ship = this.ship;
    if (impact.body.kind === "star") {
      this.damage(ship.hull + 1, "STELLAR CONTACT");
      return;
    }
    const category = landingClass(impact, this.safeLanding);
    const body = impact.body;
    if (category === "safe") {
      this.touchdown(impact);
      this.notify(
        `TOUCHDOWN · ${body.name} · Enter for port services`,
        "success",
        5,
      );
      this.onEvent("land");
      return;
    }
    const anglePenalty = impact.upright < 0.2 ? 1.5 : 1;
    const hitDamage = Math.max(
      5,
      (impact.speed - this.safeLanding * 0.7) * 5.2 * anglePenalty,
    );
    const certainlyFatal =
      impact.speed > this.safeLanding * 3.2 ||
      impact.normalSpeed > this.safeLanding * 2.75;
    this.damage(
      certainlyFatal ? ship.hull + 1 : hitDamage,
      `${category === "fatal" ? "HARD IMPACT" : "ROUGH LANDING"} · ${impact.speed.toFixed(1)} km/s`,
    );
    if (this.over) return;
    if (
      impact.upright > -0.05 &&
      impact.normalSpeed < this.safeLanding * 1.9 &&
      impact.speed < this.safeLanding * 2.25
    ) {
      this.touchdown(impact);
      this.onEvent("rough");
    } else {
      const nx = Math.cos(impact.normal),
        ny = Math.sin(impact.normal);
      const rvn =
        impact.relativeVelocity.x * nx + impact.relativeVelocity.y * ny;
      ship.x = impact.point.x + nx * (1.35 + 0.06);
      ship.y = impact.point.y + ny * (1.35 + 0.06);
      ship.vx =
        impact.bodyState.vx +
        (impact.relativeVelocity.x - 1.18 * Math.min(rvn, 0) * nx) * 0.83;
      ship.vy =
        impact.bodyState.vy +
        (impact.relativeVelocity.y - 1.18 * Math.min(rvn, 0) * ny) * 0.83;
      ship.omega += this.hazardRng.range(-0.8, 0.8);
      this.onEvent("damage");
    }
  }

  touchdown(impact) {
    const ship = this.ship;
    ship.landed = impact.body.id;
    ship.groundAngle = impact.normal - impact.body.spin * impact.duration;
    ship.power = 0;
    ship.launchBody = null;
    ship.launchGuard = 0;
    syncLanded(ship, this.universe, this.time + PHYSICS_STEP);
    this.landings++;
    if (this.mission?.type === "LAND" && this.targetId === impact.body.id)
      this.completeMission();
    if (this.placeTarget === impact.body.id) {
      this.placeTarget = null;
      this.missionIndex = 0;
      this.refreshPrediction();
    }
  }

  damage(amount, reason) {
    if (this.over || amount <= 0) return;
    this.ship.hull = Math.max(0, this.ship.hull - amount);
    this.lastDamage = performance.now() / 1000;
    if (amount > 2) {
      this.notify(`${reason} · −${Math.round(amount)} hull`, "danger", 4);
      this.onEvent("damage");
    }
    if (this.ship.hull <= 0) this.endRun(reason);
  }

  endRun(reason) {
    this.over = true;
    this.started = false;
    this.modal = "gameover";
    this.ship.power = 0;
    this.best = Math.max(this.best, this.score);
    localStorage.setItem("escapeV.best", String(this.best));
    this.endReason = reason;
    this.onEvent("gameover");
  }

  applyHazards(dt) {
    const ship = this.ship;
    if (ship.landed) {
      ship.heat = Math.max(0, ship.heat - dt);
      return;
    }
    let heat = 0;
    for (const system of this.universe.relevantSystems(ship, 300)) {
      const star = system.star,
        state = this.bodyState(star.id);
      const r = Math.hypot(ship.x - state.x, ship.y - state.y);
      const zone = star.radius * star.heatRadius;
      if (r < zone) {
        const severity = clamp(1 - r / zone, 0, 1);
        heat = Math.max(heat, severity);
        const dps =
          (star.starKind === "neutron"
            ? 17
            : star.starKind === "blue"
              ? 8
              : 4.5) *
          severity *
          (1 - UPGRADES.shield.values[this.upgrades.shield]);
        this.damage(dps * dt, "THERMAL FAILURE");
      }
    }
    ship.heat = lerp(ship.heat, heat, Math.min(1, dt * 3));
    const nearest = this.gravity?.nearest;
    if (nearest?.body.ring) {
      const { body, state } = nearest;
      const r = Math.hypot(ship.x - state.x, ship.y - state.y);
      if (r > body.ring.inner && r < body.ring.outer) {
        ship.ringClock -= dt;
        if (ship.ringClock <= 0) {
          ship.ringClock = this.hazardRng.range(0.65, 1.7);
          const hit =
            this.hazardRng.range(2, 6) *
            (1 - UPGRADES.shield.values[this.upgrades.shield] * 0.5);
          this.damage(hit, "DEBRIS STRIKE");
        }
      }
    }
  }

  step(dt, controls) {
    if (this.over || !this.started || this.modal) return;
    const time = this.time;
    if (this.ship.justLaunched) {
      this.ship.justLaunched = false;
      this.notify(
        "CLEAR OF THE PAD · ↓ points retrograde · burn gently to land",
        "info",
        7,
      );
      this.onEvent("launch");
    }
    const result = advanceShip(this.ship, this.universe, time, dt, controls);
    this.time += dt;
    this.gravity = result.gravity;
    if (result.impact) this.resolveImpact(result.impact);
    this.applyHazards(dt);
    const nearestSystem = this.universe.nearestSystem(this.ship);
    if (
      !this.systemsVisited.has(nearestSystem.index) &&
      Math.hypot(this.ship.x - nearestSystem.x, this.ship.y - nearestSystem.y) <
        nearestSystem.radius
    ) {
      this.systemsVisited.add(nearestSystem.index);
      this.notify(
        `${nearestSystem.name.toUpperCase()} · New star system charted`,
        "success",
        6,
      );
      this.onEvent("discover");
    }
    this.universe.maintain(this.ship);
    if (this.mission?.type === "SURVEY") {
      const b = this.targetBody,
        p = this.targetState();
      const d = Math.hypot(this.ship.x - p.x, this.ship.y - p.y);
      if (
        !this.ship.landed &&
        d > b.radius + 2 &&
        d < b.radius + Math.max(14, b.radius * 0.6)
      ) {
        this.mission.scan += dt;
        if (this.mission.scan >= 3) this.completeMission();
      } else this.mission.scan = Math.max(0, this.mission.scan - dt * 2);
    }
    if (this.ship.fuel <= 0.001 && !this.ship.landed) {
      this.strandedTime += dt;
      if (this.strandedTime > 5 && !this.rescueOffered) {
        this.rescueOffered = true;
        this.notify(
          "TANK DRY · RCS still answers · Esc for emergency recovery",
          "danger",
          8,
        );
      }
    } else {
      this.strandedTime = 0;
      this.rescueOffered = false;
    }
  }

  update(realDt, controls) {
    this.elapsedReal += realDt;
    if (!this.started || this.over || this.modal) {
      this.accumulator = 0;
      return;
    }
    const warp = controls.warp ? 8 : 1;
    this.accumulator += Math.min(realDt, 0.1) * warp;
    let steps = 0;
    while (
      this.accumulator + 1e-10 >= PHYSICS_STEP &&
      steps < 70 &&
      !this.over &&
      !this.modal
    ) {
      this.step(PHYSICS_STEP, controls);
      this.accumulator = Math.max(0, this.accumulator - PHYSICS_STEP);
      steps++;
    }
    this.predictionClock -= realDt;
    if (this.predictionClock <= 0) {
      this.refreshPrediction();
      this.predictionClock = controls.warp ? 0.12 : 0.22;
    }
  }

  refreshPrediction() {
    if (!this.ship || !this.targetId) return;
    this.prediction = predictPath(
      this.universe,
      this.ship,
      this.time,
      this.targetId,
      this.forecastHorizon,
    );
  }

  updateCamera(realDt, input, width, height, coarse = false) {
    this.viewWidth = width;
    this.viewHeight = height;
    if (input.zoomOut)
      this.camera.bias = Math.max(
        0.075,
        this.camera.bias * Math.exp(-1.35 * realDt),
      );
    if (input.zoomIn)
      this.camera.bias = Math.min(
        12,
        this.camera.bias * Math.exp(1.35 * realDt),
      );
    if (Number.isFinite(input.wheelDelta) && input.wheelDelta !== 0) {
      this.camera.bias = clamp(
        this.camera.bias * Math.exp(-input.wheelDelta * 0.0012),
        0.075,
        12,
      );
      input.wheelDelta = 0;
    }
    const ship = this.ship,
      target = this.targetState(),
      targetDistance = target
        ? Math.hypot(target.x - ship.x, target.y - ship.y)
        : Infinity;
    const impactSoon = this.prediction?.impact?.timeFromNow < 14;
    ship.safeApproach =
      !ship.landed &&
      ((this.gravity?.nearest?.altitude || Infinity) < 24 || impactSoon);
    if (ship.safeApproach) {
      const impact = impactSoon ? this.prediction.impact : null,
        b = impact?.body || this.gravity.nearest.body;
      const state = impact?.bodyState || this.gravity.nearest.state;
      const normal =
        impact?.normal ?? Math.atan2(ship.y - state.y, ship.x - state.x);
      const rvx = ship.vx - state.vx,
        rvy = ship.vy - state.vy;
      ship.touchdownHint = {
        speed: Math.hypot(rvx, rvy),
        upright: Math.cos(ship.angle - normal),
        normal,
        body: b,
        safe:
          Math.hypot(rvx, rvy) < this.safeLanding &&
          Math.cos(ship.angle - normal) > 0.34,
        near: (this.gravity?.nearest?.altitude || 0) < 6,
      };
    } else ship.touchdownHint = null;
    const system = this.universe.nearestSystem(ship);
    const fullScale =
      Math.min(width * 0.88, height * (coarse ? 0.56 : 0.76)) /
      (system.radius * 2);
    let focus = { x: ship.x, y: ship.y },
      desired = this.camera.zoom;
    this.camera.systemView = !!input.systemView;
    if (input.systemView) {
      focus = { x: system.x, y: system.y };
      desired = fullScale;
    } else {
      const impactSoon = this.prediction?.impact?.timeFromNow < 12;
      const localLanding =
        this.gravity?.nearest?.body?.kind === "moon" &&
        this.gravity.nearest.altitude < 16;
      const closeGround =
        targetDistance < 42 ||
        localLanding ||
        (this.gravity?.nearest?.altitude ?? Infinity) < 5;
      if (ship.landed || impactSoon || closeGround) {
        const subject = impactSoon
          ? this.prediction.impact.point
          : target && Math.hypot(target.x - ship.x, target.y - ship.y) < 45
            ? target
            : {
                x: ship.x + Math.cos(ship.angle) * 4,
                y: ship.y + Math.sin(ship.angle) * 4,
              };
        focus = {
          x: lerp(ship.x, subject.x, 0.28),
          y: lerp(ship.y, subject.y, 0.28),
        };
        desired = coarse ? 3.25 : 3.8;
      } else if (target) {
        const dx = Math.abs(target.x - ship.x),
          dy = Math.abs(target.y - ship.y);
        const fitX = (width * (coarse ? 0.65 : 0.57)) / Math.max(dx, 1);
        const fitY = (height * (coarse ? 0.35 : 0.48)) / Math.max(dy, 1);
        desired = Math.min(coarse ? 2.7 : 3.2, fitX, fitY);
        focus = { x: (ship.x + target.x) * 0.5, y: (ship.y + target.y) * 0.5 };
      }
      desired = clamp(desired * this.camera.bias, fullScale, coarse ? 12 : 14);
    }
    const posEase = 1 - Math.exp(-realDt * 3.5),
      zoomEase = 1 - Math.exp(-realDt * 4.2);
    this.camera.x = lerp(this.camera.x, focus.x, posEase);
    this.camera.y = lerp(this.camera.y, focus.y, posEase);
    this.camera.zoom = Math.exp(
      lerp(
        Math.log(this.camera.zoom),
        Math.log(Math.max(0.001, desired)),
        zoomEase,
      ),
    );
    this.viewport = {
      x: this.camera.x,
      y: this.camera.y,
      zoom: this.camera.zoom,
    };
  }

  openStation() {
    if (!this.ship.landed || this.over) return false;
    this.modal = "station";
    this.ship.power = 0;
    this.onEvent("station");
    return true;
  }

  fuelCost() {
    return Math.max(0, Math.ceil((this.maxFuel - this.ship.fuel) * 0.65));
  }
  repairCost() {
    return Math.max(0, Math.ceil((this.maxHull - this.ship.hull) * 1.25));
  }
  buyFuel() {
    const missing = Math.max(0, this.maxFuel - this.ship.fuel);
    const amount = Math.min(
      missing,
      Math.floor((this.money / 0.65) * 100) / 100,
    );
    if (amount <= 0) return;
    const cost = Math.ceil(amount * 0.65);
    this.money -= cost;
    this.ship.fuel = Math.min(this.maxFuel, this.ship.fuel + amount);
    this.onEvent("buy");
    this.notify(
      amount + 0.0001 >= missing
        ? "TANKS FULL"
        : `PARTIAL REFUEL · +${amount.toFixed(1)} kg`,
      "success",
      2,
    );
  }
  repair() {
    const cost = this.repairCost();
    if (cost <= 0 || this.money < cost) return;
    this.money -= cost;
    this.ship.hull = this.maxHull;
    this.onEvent("buy");
    this.notify("HULL RESTORED", "success", 2);
  }
  upgradePrice(type) {
    const level = this.upgrades[type];
    return UPGRADES[type].costs[level] ?? null;
  }
  stockForBody(body) {
    if (!body?.upgrades) return [];
    return Object.keys(UPGRADES).filter(
      (type) =>
        body.id === "s0-p0" ||
        hashString(`${this.seed}:${body.id}:${type}`) % 100 < 48,
    );
  }

  upgradeAvailable(type) {
    const body = this.universe.body(this.ship.landed);
    return this.stockForBody(body).includes(type);
  }
  buyUpgrade(type) {
    const cost = this.upgradePrice(type);
    if (cost === null || this.money < cost || !this.upgradeAvailable(type))
      return;
    const oldMaxFuel = this.maxFuel,
      oldMaxHull = this.maxHull;
    this.money -= cost;
    this.upgrades[type]++;
    this.ship.thrust = UPGRADES.engine.values[this.upgrades.engine];
    this.ship.torque = UPGRADES.rcs.values[this.upgrades.rcs];
    if (oldMaxFuel !== this.maxFuel)
      this.ship.fuel += this.maxFuel - oldMaxFuel;
    if (oldMaxHull !== this.maxHull)
      this.ship.hull += this.maxHull - oldMaxHull;
    this.onEvent("buy");
    this.notify(`${UPGRADES[type].name.toUpperCase()} INSTALLED`, "success", 3);
    this.refreshPrediction();
  }
  sellUpgrade(type) {
    const level = this.upgrades[type];
    if (level <= 0) return;
    const refund = Math.floor(UPGRADES[type].costs[level - 1] * 0.6);
    this.upgrades[type]--;
    this.money += refund;
    this.ship.thrust = UPGRADES.engine.values[this.upgrades.engine];
    this.ship.torque = UPGRADES.rcs.values[this.upgrades.rcs];
    this.ship.fuel = Math.min(this.ship.fuel, this.maxFuel);
    this.ship.hull = Math.min(this.ship.hull, this.maxHull);
    this.onEvent("sell");
    this.notify(
      `${UPGRADES[type].name.toUpperCase()} SOLD · +${refund} cr`,
      "info",
      3,
    );
    this.refreshPrediction();
  }

  rescue() {
    if (
      this.ship.fuel > 0.05 ||
      this.ship.landed ||
      this.strandedTime < 5 ||
      this.over
    )
      return false;
    const charge = Math.min(this.money, 120);
    this.money -= charge;
    this.ship.fuel = Math.max(35, this.ship.fuel);
    this.ship.hull = Math.max(40, this.ship.hull);
    this.ship.landed = "s0-p0";
    this.ship.groundAngle = -Math.PI / 2;
    this.ship.power = 0;
    this.time += 45;
    syncLanded(this.ship, this.universe, this.time);
    this.strandedTime = 0;
    this.modal = null;
    this.accumulator = 0;
    this.notify(`RECOVERY COMPLETE · ${charge} cr fee · 45 s lost`, "info", 6);
    this.onEvent("rescue");
    this.refreshPrediction();
    return true;
  }

  toggleSound() {
    this.sound = !this.sound;
    localStorage.setItem("escapeV.sound", this.sound ? "on" : "off");
    this.onEvent("sound");
  }
}
