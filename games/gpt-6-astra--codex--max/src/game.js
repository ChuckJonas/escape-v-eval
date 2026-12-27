import { Universe, random } from "./universe.js";
import {
  STEP,
  SHIP_RADIUS,
  clamp,
  wrap,
  gravity,
  integrate,
  collision,
  reference,
  landingRating,
  predict,
  orbitBand,
} from "./physics.js";
import { Renderer } from "./render.js";
import { UI } from "./ui.js";
import { CockpitAudio } from "./audio.js";

class Game {
  constructor() {
    this.canvas = document.querySelector("#space");
    this.audio = new CockpitAudio();
    try {
      this.best = Number(localStorage.getItem("escape-v-best")) || 0;
      this.audio.enabled = localStorage.getItem("escape-v-sound") !== "off";
    } catch {
      this.best = 0;
    }
    this.input = {};
    this.modal = null;
    this.lastFrame = 0;
    this.accumulator = 0;
    this.clock = 0;
    this.lastPrediction = -10;
    this.lastUI = -10;
    this.playerZoom = 1;
    this.zoomManual = false;
    this.pointerMap = new Map();
    this.newRun();
    this.renderer = new Renderer(this);
    this.ui = new UI(this);
    this.bindInput();
    requestAnimationFrame((t) => this.frame(t));
    // Expose the live simulation for deterministic regression tests and debugging.
    window.escapeV = this;
  }
  newRun(seed) {
    this.seed = seed ?? Math.floor(Math.random() * 2147483647);
    this.rng = random(this.seed ^ 7853);
    this.universe = new Universe(this.seed);
    this.system = this.universe.systems.get(0);
    this.system.visited = true;
    this.time = 0;
    this.credits = 180;
    this.score = 0;
    this.completed = 0;
    this.visited = new Set([0]);
    this.reserves = new Set();
    this.debt = 0;
    this.distanceFlown = 0;
    this.ended = false;
    this.modal = null;
    this.stabilizer = true;
    this.autopilot = false;
    this.pilotDeparture = null;
    this.thrustCommand = 0;
    this.input = {};
    this.accumulator = 0;
    this.lastTurn = -1;
    this.playerZoom = 1;
    this.zoomManual = false;
    this.lastPrediction = -10;
    this.startedAt = this.clock || 0;
    const b = this.system.home,
      p = this.universe.state(b, 0),
      a = -0.8;
    this.ship = {
      x: p.x + Math.cos(a) * (b.radius + SHIP_RADIUS),
      y: p.y + Math.sin(a) * (b.radius + SHIP_RADIUS),
      vx: p.vx,
      vy: p.vy,
      a,
      w: 0,
      rcs: 0,
      throttle: 0,
      fuel: 100,
      hull: 100,
      upgrades: {},
      landed: { bodyId: b.id, angle: a },
    };
    this.lastStation = b.id;
    this.lastReference = b.id;
    this.missions = [
      this.makeMission("scan", this.system.moon, 180, "A little further."),
      this.makeMission("land", this.system.inner, 340, "A warm welcome."),
      this.makeMission(
        "discover",
        this.universe.systems.get(1).star,
        620,
        "Beyond the familiar.",
      ),
    ];
    this.missionIndex = 0;
    this.targetId = this.missions[0].bodyId;
    this.states = this.universe.sample(this.time);
    this.ref = reference(this.ship, this.states);
    this.prediction = { points: [], marks: [], impact: null, closest: null };
    this.message = {
      speaker: "VERDANT CONTROL",
      text: "You’re cleared for departure, courier. Make something of the quiet.",
      until: (this.clock || 0) + 18,
    };
    this.referenceNotice = "";
    this.referenceUntil = 0;
    this.missionSequence = 0;
    this.hazard = "";
    this.arrivedTarget = null;
    if (this.ui) {
      this.ui.close();
      this.ui.update();
      this.renderer.resetCamera();
    }
  }
  get target() {
    return this.universe.get(this.targetId);
  }
  get mission() {
    return this.missions[this.missionIndex];
  }
  get fuelCapacity() {
    return 100 + 40 * (this.ship.upgrades.tank || 0);
  }
  get thrust() {
    return (
      38 *
      (1 + 0.25 * (this.ship.upgrades.engine || 0)) *
      (this.ship.upgrades.sail && this.ref.g < 1.2 ? 2 : 1)
    );
  }
  get warp() {
    return this.input.warp && !this.modal && !this.ended ? 3 : 1;
  }
  makeMission(type, body, reward, title) {
    const titles = {
      scan: [
        "A signal in the static.",
        "Leave a light on.",
        "The listening post.",
      ],
      land: [
        "Precious little things.",
        "Someone is waiting.",
        "Signed, sealed, delivered.",
      ],
      orbit: [
        "The long way round.",
        "A moment of weightlessness.",
        "An orbital postcard.",
      ],
      discover: [
        "Beyond the familiar.",
        "The next pale sun.",
        "A little more universe.",
      ],
    };
    return {
      id: Math.floor(this.rng() * 1e9),
      type,
      bodyId: body.id,
      reward: Math.round(reward),
      title:
        title || titles[type][Math.floor(this.rng() * titles[type].length)],
      progress: 0,
    };
  }
  missionDescription(m) {
    const b = this.universe.get(m.bodyId);
    return m.type === "scan"
      ? `Survey ${b.name} · within 95 m, below 65 m/s`
      : m.type === "land"
        ? `Deliver a sealed parcel to ${b.name}`
        : m.type === "orbit"
          ? `Hold orbit around ${b.name} for 6 seconds`
          : `Reach the ${this.universe.systems.get(b.system).name} system`;
  }
  notify(speaker, text, duration = 9) {
    this.message = { speaker, text, until: this.clock + duration };
  }
  selectTarget(id) {
    this.targetId = id;
    this.arrivedTarget = null;
    this.lastPrediction = -10;
    this.zoomManual = false;
    this.playerZoom = 1;
    this.audio.ping();
  }
  nextMission() {
    this.missionIndex = (this.missionIndex + 1) % this.missions.length;
    this.selectTarget(this.mission.bodyId);
    this.notify("FLIGHT COMPUTER", this.missionDescription(this.mission), 5);
  }
  toggleStabilizer() {
    this.stabilizer = !this.stabilizer;
    this.audio.ping();
  }
  togglePilot() {
    if (!this.ship.upgrades.computer) {
      this.notify(
        "FLIGHT COMPUTER",
        "Rendezvous pilot is available from station outfitters.",
      );
      return;
    }
    this.autopilot = !this.autopilot;
    this.pilotDeparture = null;
    this.notify(
      "FLIGHT COMPUTER",
      this.autopilot
        ? "Pilot engaged. Tracking the selected destination. Manual thrust or turning takes control."
        : "Pilot disengaged. You have the ship.",
    );
    this.audio.ping();
  }
  emergencyFuel() {
    if (this.reserves.has(this.system.index)) return;
    this.reserves.add(this.system.index);
    this.ship.fuel = Math.min(this.fuelCapacity, this.ship.fuel + 30);
    const pay = Math.min(this.credits, 60);
    this.credits -= pay;
    this.debt += 60 - pay;
    this.notify(
      "COURIER NETWORK",
      "Reserve canister opened. 30 fuel. Any unpaid 60-credit charge comes from your next delivery.",
    );
    this.audio.ping();
  }
  bindInput() {
    const keys = {
      ArrowLeft: "left",
      ArrowRight: "right",
      ArrowUp: "prograde",
      ArrowDown: "retrograde",
      " ": "thrust",
      w: "warp",
      v: "view",
      "-": "zoomOut",
      "=": "zoomIn",
      "+": "zoomIn",
    };
    window.addEventListener("keydown", (e) => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (keys[k] || ["Tab", "Escape", "Enter", "s", "t", "a"].includes(k))
        e.preventDefault();
      this.audio.unlock();
      if (e.repeat && (!keys[k] || this.modal)) return;
      if (k === "Escape") {
        if (this.ended) return;
        if (this.modal) this.ui.close();
        else this.ui.open("pause");
        return;
      }
      if (this.modal) {
        this.ui.menuKey(k);
        return;
      }
      if (this.ended) return;
      if (keys[k]) {
        this.input[keys[k]] = true;
        if (
          ["left", "right", "thrust", "prograde", "retrograde"].includes(
            keys[k],
          )
        )
          this.autopilot = false;
      }
      if (k === "s") this.toggleStabilizer();
      if (k === "Tab") this.nextMission();
      if (k === "t") this.ui.open("map");
      if (k === "Enter" && this.ship.landed) this.ui.open("station");
      if (k === "a") this.togglePilot();
    });
    window.addEventListener("keyup", (e) => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (keys[k]) {
        this.input[keys[k]] = false;
        e.preventDefault();
      }
    });
    const clear = () => {
      this.input = {};
      document
        .querySelectorAll(".holding")
        .forEach((e) => e.classList.remove("holding"));
    };
    window.addEventListener("blur", () => {
      clear();
      if (!this.ended && !this.modal) this.ui.open("pause");
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        clear();
        if (!this.ended && !this.modal) this.ui.open("pause");
      }
    });
    document.querySelectorAll("[data-hold]").forEach((el) => {
      const action = el.dataset.hold;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (this.modal || this.ended) return;
        el.setPointerCapture(e.pointerId);
        this.input[action] = true;
        el.classList.add("holding");
        this.audio.unlock();
        if (
          ["left", "right", "thrust", "prograde", "retrograde"].includes(action)
        )
          this.autopilot = false;
      });
      const release = () => {
        this.input[action] = false;
        el.classList.remove("holding");
      };
      el.addEventListener("pointerup", release);
      el.addEventListener("pointercancel", release);
      el.addEventListener("lostpointercapture", release);
    });
    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (this.modal) return;
        this.zoomManual = true;
        this.playerZoom = clamp(
          this.playerZoom * Math.exp(-e.deltaY * 0.0012),
          0.025,
          10,
        );
      },
      { passive: false },
    );
    this.canvas.style.touchAction = "none";
    this.canvas.addEventListener("pointerdown", (e) => {
      this.pointerMap.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.canvas.setPointerCapture(e.pointerId);
      this.pinchDistance = null;
      this.audio.unlock();
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.pointerMap.has(e.pointerId)) return;
      this.pointerMap.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointerMap.size === 2) {
        const p = [...this.pointerMap.values()],
          d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        if (this.pinchDistance) {
          this.zoomManual = true;
          this.playerZoom = clamp(
            (this.playerZoom * d) / this.pinchDistance,
            0.025,
            10,
          );
        }
        this.pinchDistance = d;
      }
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"])
      this.canvas.addEventListener(name, (e) => {
        this.pointerMap.delete(e.pointerId);
        this.pinchDistance = null;
      });
  }
  control(dt) {
    const s = this.ship,
      i = this.input,
      r = this.ref;
    let torque = 0,
      desired = null,
      command = i.thrust ? 1 : 0;
    if (i.left || i.right) {
      torque = (Number(!!i.right) - Number(!!i.left)) * 4.6;
      this.lastTurn = this.time;
    } else if (i.prograde || i.retrograde) {
      if (r.relativeSpeed > 0.25)
        desired = Math.atan2(r.vy, r.vx) + (i.retrograde ? Math.PI : 0);
    } else if (this.autopilot) {
      const pilot = this.pilotCommand();
      desired = pilot.desired;
      command = pilot.command;
    }

    if (desired !== null) {
      const error = wrap(desired - s.a);
      torque = clamp(error * 8.5 - s.w * 5.2, -4.6, 4.6);
    } else if (
      !i.left &&
      !i.right &&
      this.stabilizer &&
      this.time - this.lastTurn > 0.16
    )
      torque = clamp(-s.w * 8, -4.6, 4.6);
    s.rcs = torque / 4.6;
    s.w += torque * dt;
    s.a = wrap(s.a + s.w * dt);
    this.thrustCommand = command;
    if (command > 0 && s.fuel > 0)
      s.throttle = Math.min(command, s.throttle + dt * 1.8);
    else s.throttle = 0;
    if (s.throttle > 0) {
      const cost = s.throttle * dt * 1.25;
      if (cost > s.fuel) s.throttle *= s.fuel / cost;
      s.fuel = Math.max(0, s.fuel - cost);
    }
  }
  pilotCommand() {
    const s = this.ship,
      target = this.target;
    let p = this.universe.state(target, this.time),
      dx = s.x - p.x,
      dy = s.y - p.y,
      d = Math.hypot(dx, dy);
    if (s.landed && !this.pilotDeparture) {
      const body = this.universe.get(s.landed.bodyId),
        origin = this.universe.state(body, this.time);
      const separation =
        Math.hypot(p.x - origin.x, p.y - origin.y) -
        body.radius -
        target.radius;
      this.pilotDeparture = {
        body,
        angle: s.landed.angle,
        height: clamp(separation * 0.2, 24, 65),
      };
    }
    if (this.pilotDeparture) {
      const departure = this.pilotDeparture,
        origin = this.universe.state(departure.body, this.time);
      const altitude =
        Math.hypot(s.x - origin.x, s.y - origin.y) -
        departure.body.radius -
        SHIP_RADIUS;
      if (altitude < departure.height)
        return {
          desired: departure.angle,
          command: Math.abs(wrap(departure.angle - s.a)) < 0.25 ? 1 : 0,
        };
      this.pilotDeparture = null;
    }
    let altitude = d - target.radius - SHIP_RADIUS,
      waypoint = false;
    // Route around hot stars and intervening terrain, using a moving tangent
    // waypoint. The controller still has only the same engine and RCS as you.
    const ux = -dx / d,
      uy = -dy / d;
    for (const obstacle of this.states) {
      const body = obstacle.body;
      if (body.id === target.id) continue;
      const ox = obstacle.x - s.x,
        oy = obstacle.y - s.y,
        along = ox * ux + oy * uy;
      const clearance =
        body.kind === "star" ? body.radius * 3.5 + 110 : body.radius + 80;
      const side = ox * -uy + oy * ux;
      if (along > 40 && along < d && Math.abs(side) < clearance) {
        const sign = side >= 0 ? -1 : 1;
        p = {
          ...obstacle,
          x: obstacle.x - uy * sign * (clearance + 80),
          y: obstacle.y + ux * sign * (clearance + 80),
        };
        dx = s.x - p.x;
        dy = s.y - p.y;
        d = Math.hypot(dx, dy);
        altitude = d;
        waypoint = true;
        break;
      }
    }
    const speed = waypoint
      ? Math.min(145, d * 0.5)
      : Math.min(145, Math.max(1.3, altitude * 0.21));
    const gravityHere = gravity(s.x, s.y, this.states);
    const ax =
      ((-dx / d) * speed - (s.vx - p.vx)) * 0.85 - gravityHere.x + p.ax;
    const ay =
      ((-dy / d) * speed - (s.vy - p.vy)) * 0.85 - gravityHere.y + p.ay;
    const desired = Math.atan2(ay, ax),
      error = Math.abs(wrap(desired - s.a));
    return {
      desired,
      command: error < 0.32 ? clamp(Math.hypot(ax, ay) / this.thrust, 0, 1) : 0,
    };
  }
  tick(dt) {
    const s = this.ship;
    this.states = this.universe.sample(this.time, s.x);
    this.ref = reference(s, this.states);
    this.control(dt);
    const after = this.universe.sample(this.time + dt, s.x),
      fx = Math.cos(s.a) * this.thrust * s.throttle,
      fy = Math.sin(s.a) * this.thrust * s.throttle;
    if (s.landed) {
      const p = after.find((p) => p.body.id === s.landed.bodyId),
        b = p.body,
        a = s.landed.angle;
      const g = gravity(s.x, s.y, this.states),
        outward =
          (g.x + fx - p.ax) * Math.cos(a) + (g.y + fy - p.ay) * Math.sin(a);
      if (outward > 0.6 && s.throttle > 0) {
        s.landed = null;
        this.arrivedTarget = null;
        this.notify(
          "FLIGHT COMPUTER",
          innerWidth <= 700
            ? "Positive climb. Short burns, then coast. Hold RETRO and thrust to brake."
            : "Positive climb. Short burns, then coast. Hold ↓ and thrust to brake.",
          7,
        );
      } else {
        s.x = p.x + Math.cos(a) * (b.radius + SHIP_RADIUS);
        s.y = p.y + Math.sin(a) * (b.radius + SHIP_RADIUS);
        s.vx = p.vx;
        s.vy = p.vy;
      }
    }
    if (!s.landed) {
      const old = { x: s.x, y: s.y, vx: s.vx, vy: s.vy },
        next = integrate(s, dt, this.states, after, fx, fy),
        hit = collision(old, next, this.states, after);
      this.distanceFlown += Math.hypot(next.x - s.x, next.y - s.y);
      Object.assign(s, next);
      if (hit) {
        const p = after.find((p) => p.body.id === hit.body.id),
          normal = Math.atan2(hit.ny, hit.nx),
          angle = wrap(s.a - normal),
          rating = landingRating(
            hit.speed,
            angle,
            hit.body,
            s.upgrades.legs || 0,
          );
        if (rating === "fatal") {
          s.hull = 0;
          this.endRun(
            hit.body.kind === "star"
              ? "The sun kept your ship."
              : `A hard arrival at ${hit.body.name}.`,
          );
          return;
        }
        if (rating === "risky") {
          const damage =
            clamp((hit.speed - 12) * 1.35 + Math.abs(angle) * 12, 7, 95) /
            (1 + 0.3 * (s.upgrades.legs || 0));
          s.hull = Math.max(0, s.hull - damage);
          this.audio.ping("damage");
          this.notify(
            `${hit.body.name.toUpperCase()} CONTROL`,
            `Rough landing · ${Math.round(damage)} hull damage. Repair is available at the station.`,
            9,
          );
        } else {
          this.audio.ping();
          this.notify(
            `${hit.body.name.toUpperCase()} CONTROL`,
            "Landing confirmed. Welcome in, courier. Enter opens the station.",
            8,
          );
        }
        if (s.hull <= 0) {
          this.endRun("The landing gear had one landing too many.");
          return;
        }
        s.landed = { bodyId: hit.body.id, angle: normal };
        s.x = p.x + hit.nx * (hit.body.radius + SHIP_RADIUS);
        s.y = p.y + hit.ny * (hit.body.radius + SHIP_RADIUS);
        s.vx = p.vx;
        s.vy = p.vy;
        s.w = 0;
        s.a = normal;
        s.throttle = 0;
        this.input.thrust = false;
        this.autopilot = false;
        this.lastStation = hit.body.id;
        this.zoomManual = false;
        this.playerZoom = 1;
      }
    }
    this.time += dt;
    this.states = after;
    this.ref = reference(s, after);
    if (this.ref.dominant.body.id !== this.lastReference) {
      if (this.lastReference) {
        this.referenceNotice = `FRAME → ${this.ref.dominant.body.name.toUpperCase()}`;
        this.referenceUntil = this.clock + 4;
      }
      this.lastReference = this.ref.dominant.body.id;
    }
    this.hazards(dt);
    this.updateMissions(dt);
    this.checkSystems();
    if (s.hull <= 0 && !this.ended)
      this.endRun(
        this.hazard === "Stellar heat"
          ? "Too close to the light."
          : this.hazard === "Radiation"
            ? "The shielding finally gave way."
            : "The last of the hull slipped away.",
      );
  }
  hazards(dt) {
    this.hazard = "";
    if (this.ship.landed) return;
    const shield = 0.6 ** (this.ship.upgrades.shield || 0);
    for (const p of this.states) {
      const b = p.body,
        d = Math.hypot(this.ship.x - p.x, this.ship.y - p.y);
      let rate = 0;
      if (b.kind === "star" && d < b.radius * 3.4) {
        this.hazard = "Stellar heat";
        rate = (1 - d / (b.radius * 3.4)) * 14;
      } else if (b.hazard === "Radiation" && d < b.radius * 3) {
        this.hazard = "Radiation";
        rate = (1 - d / (b.radius * 3)) * (1 + b.system * 0.45);
      } else if (b.rings && d > b.radius * 1.45 && d < b.radius * 1.95) {
        this.hazard = "Debris belt";
        rate = 0.6 + b.system * 0.25;
      }
      this.ship.hull = Math.max(0, this.ship.hull - rate * shield * dt);
    }
  }
  updateMissions(dt) {
    for (let idx = 0; idx < this.missions.length; idx++) {
      const m = this.missions[idx],
        b = this.universe.get(m.bodyId),
        p = this.universe.state(b, this.time),
        dx = this.ship.x - p.x,
        dy = this.ship.y - p.y,
        d = Math.hypot(dx, dy),
        vx = this.ship.vx - p.vx,
        vy = this.ship.vy - p.vy,
        radial = (vx * dx + vy * dy) / d;
      let done = false;
      if (m.type === "scan") {
        const valid = d - b.radius < 95 && Math.hypot(vx, vy) < 65;
        m.progress = clamp(m.progress + (valid ? dt / 2.2 : -dt * 0.15), 0, 1);
        done = m.progress >= 1;
      }
      if (m.type === "land") done = this.ship.landed?.bodyId === b.id;
      if (m.type === "orbit") {
        const band = orbitBand(b),
          alt = d - b.radius - SHIP_RADIUS,
          vel = Math.hypot(vx, vy),
          vc = Math.sqrt(b.mu / d),
          valid =
            alt > band.min &&
            alt < band.max &&
            Math.abs(radial) < 9 &&
            vel > vc * 0.72 &&
            vel < vc * 1.3;
        m.progress = clamp(m.progress + (valid ? dt / 6 : -dt * 0.1), 0, 1);
        done = m.progress >= 1;
      }
      if (m.type === "discover") {
        const destination = this.universe.systems.get(b.system);
        done =
          this.system.index === b.system &&
          Math.hypot(this.ship.x - destination.x, this.ship.y - destination.y) <
            destination.radius;
      }
      if (done) {
        this.score += m.reward;
        const paid = Math.min(this.debt, m.reward);
        this.debt -= paid;
        this.credits += m.reward - paid;
        this.completed++;
        this.best = Math.max(this.best, this.score);
        try {
          localStorage.setItem("escape-v-best", String(this.best));
        } catch {}
        this.audio.ping("reward");
        this.notify(
          "COURIER NETWORK",
          `Contract complete. +${m.reward} credits${paid ? ` · ${paid} reserve debt paid` : ""}. ${m.type === "scan" && this.completed === 1 ? `${b.name}’s operator has a parcel waiting for you.` : "A new route is on your chart."}`,
          10,
        );
        this.missionSequence++;
        if (this.completed === 1 && m.type === "scan")
          this.missions[idx] = this.makeMission(
            "land",
            b,
            270,
            "Postmarked: Morrow.",
          );
        else if (m.type === "discover") {
          this.missions[idx] = this.makeMission(
            "land",
            this.system.home,
            400 + this.system.index * 150,
            "A place to call in.",
          );
          const next = this.universe.systems.get(this.system.index + 1);
          const slot = this.missions.findIndex(
            (x, i) => i !== idx && x.type === "discover",
          );
          if (slot < 0)
            this.missions[(idx + 1) % 3] = this.makeMission(
              "discover",
              next.star,
              620 + (this.system.index + 1) * 300,
            );
        } else {
          const bs = this.system.bodies.filter(
              (x) => x.kind !== "star" && x.id !== b.id,
            ),
            dest = bs[Math.floor(this.rng() * bs.length)],
            type =
              this.rng() < 0.2 ? "orbit" : this.rng() < 0.28 ? "scan" : "land";
          this.missions[idx] = this.makeMission(
            type,
            dest,
            220 +
              this.system.index * 170 +
              Math.round(dest.orbit * 0.055) +
              (type === "orbit" ? 150 : 0),
          );
        }
        if (this.targetId === b.id) {
          this.missionIndex = idx;
          this.selectTarget(this.missions[idx].bodyId);
        }
        break;
      }
    }
    const target = this.target;
    if (
      target &&
      this.targetId !== this.mission.bodyId &&
      this.ship.landed?.bodyId === target.id &&
      this.arrivedTarget !== target.id
    ) {
      this.arrivedTarget = target.id;
      this.selectTarget(this.mission.bodyId);
    }
  }
  checkSystems() {
    let nearest = this.system,
      best = Math.hypot(
        this.ship.x - this.system.x,
        this.ship.y - this.system.y,
      );
    for (const sys of this.universe.systems.values()) {
      const d = Math.hypot(this.ship.x - sys.x, this.ship.y - sys.y);
      if (d < best) {
        best = d;
        nearest = sys;
      }
    }
    if (nearest.index !== this.system.index) {
      this.system = this.universe.ensure(nearest.index);
      this.lastPrediction = -10;
      if (!this.visited.has(nearest.index)) {
        this.visited.add(nearest.index);
        this.notify(
          "DEEP SKY NETWORK",
          `${nearest.name}. Sector ${nearest.index + 1}. New skies. Same small ship.`,
          12,
        );
      }
      this.system.visited = true;
    }
    // Keep an outward objective available after returning to a familiar system.
    if (!this.missions.some((m) => m.type === "discover")) {
      const next = this.universe.systems.get(this.system.index + 1);
      this.missions[2] = this.makeMission(
        "discover",
        next.star,
        620 + next.index * 300,
      );
    }
  }
  endRun(reason) {
    this.ended = true;
    this.ship.throttle = 0;
    this.input = {};
    this.autopilot = false;
    this.deathReason = reason;
    this.audio.ping("damage");
    this.ui.open("end");
  }
  frame(stamp) {
    const elapsed = this.lastFrame
      ? Math.min((stamp - this.lastFrame) / 1000, 0.1)
      : 0;
    this.lastFrame = stamp;
    this.clock += elapsed;
    if (!this.modal && !this.ended) {
      if (this.input.zoomIn || this.input.zoomOut) {
        this.zoomManual = true;
        this.playerZoom = clamp(
          this.playerZoom *
            Math.exp(
              (Number(!!this.input.zoomIn) - Number(!!this.input.zoomOut)) *
                elapsed *
                1.1,
            ),
          0.025,
          10,
        );
      }
      this.accumulator += elapsed * this.warp;
      let count = 0;
      while (this.accumulator + 1e-10 >= STEP && count++ < 20 && !this.ended) {
        this.tick(STEP);
        this.accumulator = Math.max(0, this.accumulator - STEP);
      }
      if (this.clock - this.lastPrediction > 0.42) {
        this.prediction = predict(
          this.ship,
          this.time,
          this.universe,
          this.target,
          65,
          this.ship.upgrades.legs || 0,
          { stabilizer: this.stabilizer, lastTurn: this.lastTurn },
        );
        this.predictionAt = this.time;
        this.lastPrediction = this.clock;
      }
    } else this.accumulator = 0;
    this.audio.update(
      this.ship.throttle,
      this.ship.rcs,
      !!this.modal || this.ended,
    );
    this.renderer.draw(elapsed);
    if (this.clock - this.lastUI > 0.1) {
      this.ui.update();
      this.lastUI = this.clock;
    }
    requestAnimationFrame((t) => this.frame(t));
  }
}

new Game();
