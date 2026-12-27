import { UPGRADES } from "./upgrades.js";
import { orbitBand } from "./physics.js";
import { distanceText } from "./render.js";

const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const number = (n) => Math.round(n).toLocaleString("en-US");
const controls = [
  ["Turn with RCS", "← / →", "Hold the left thumb arrows"],
  ["Point prograde / retrograde", "↑ / ↓", "Hold PRO / RETRO"],
  ["Main engine", "Space", "Hold THRUST"],
  ["Toggle stabilizer", "S", "Tap S"],
  ["Time warp · hold", "W", "Hold W · 3×"],
  ["Zoom out / in", "− / =", "Pinch the sky"],
  ["Next mission target", "Tab", "Tap NEXT"],
  ["Targets & star chart", "T", "Tap the map icon"],
  ["Star system view · hold", "V", "Hold the expand icon"],
  ["Station · when landed", "Enter", "Tap Open station"],
  ["Pause & flight manual", "Esc", "Tap pause"],
];

export class UI {
  constructor(g) {
    this.g = g;
    this.layer = document.querySelector("#modal-layer");
    this.modal = document.querySelector("#modal");
    this.nodes = {};
    document.querySelectorAll("[id]").forEach((n) => (this.nodes[n.id] = n));
    const click = (id, fn) =>
      this.nodes[id].addEventListener("click", () => {
        g.audio.unlock();
        fn();
      });
    click("map-button", () => this.open("map"));
    click("pause-button", () => this.open("pause"));
    click("next-target", () => g.nextMission());
    click("station-button", () => this.open("station"));
    click("stabilizer-button", () => g.toggleStabilizer());
    click("touch-stab", () => g.toggleStabilizer());
    click("dismiss-comms", () => {
      g.message.until = 0;
    });
    click("auto-view", () => {
      g.zoomManual = false;
      g.playerZoom = 1;
    });
    this.nodes["engine-bars"].innerHTML = Array.from(
      { length: 12 },
      () => "<i></i>",
    ).join("");
    this.update();
  }
  text(id, value) {
    const n = this.nodes[id];
    if (n && n.textContent !== String(value)) n.textContent = String(value);
  }
  update() {
    const g = this.g,
      s = g.ship,
      r = g.ref,
      b = r.nearest.body,
      target = g.target,
      p = g.universe.state(target, g.time),
      d = Math.hypot(s.x - p.x, s.y - p.y) - target.radius;
    this.text("system-name", g.system.name.toUpperCase());
    this.text(
      "sector",
      `SECTOR ${String(g.system.index + 1).padStart(2, "0")}`,
    );
    this.text("speed", Math.round(r.relativeSpeed));
    this.text("altitude", distanceText(r.altitude));
    this.text("nearest", b.name);
    this.text(
      "vertical-speed",
      `${r.radialSpeed >= 0 ? "+" : ""}${r.radialSpeed.toFixed(1)} m/s`,
    );
    this.text(
      "velocity-trend",
      r.radialSpeed > 1 ? "↗" : r.radialSpeed < -1 ? "↘" : "—",
    );
    this.text("reference-name", r.dominant.body.name.toUpperCase());
    this.text(
      "reference-change",
      g.clock < g.referenceUntil ? g.referenceNotice : "",
    );
    this.text("mission-title", g.mission.title);
    this.text(
      "mission-category",
      target.id === g.mission.bodyId ? "COURIER NETWORK" : "CUSTOM DESTINATION",
    );
    this.text("mission-reward", `+${g.mission.reward} ¤`);
    this.text(
      "mission-count",
      `${String(g.missionIndex + 1).padStart(2, "0")} / 03`,
    );
    const verb = {
      scan: "Survey",
      land: "Deliver to",
      orbit: "Orbit",
      discover: "Explore",
    }[g.mission.type];
    this.text(
      "mission-detail",
      `${target.id === g.mission.bodyId ? verb : "Travel to"} ${target.name} · ${distanceText(d)}`,
    );
    this.nodes["mission-progress"].style.width = g.mission.progress * 100 + "%";
    this.nodes["fuel-value"].innerHTML =
      `${Math.ceil(s.fuel)}<span>/${g.fuelCapacity}</span>`;
    this.nodes["fuel-meter"].style.width =
      (s.fuel / g.fuelCapacity) * 100 + "%";
    this.nodes["fuel-meter"].style.background =
      s.fuel < 20 ? "var(--red)" : "var(--orange)";
    this.nodes["hull-value"].innerHTML = `${Math.ceil(s.hull)}<span>%</span>`;
    this.nodes["hull-meter"].style.width = s.hull + "%";
    this.nodes["hull-meter"].style.background =
      s.hull < 30 ? "var(--red)" : "var(--green)";
    this.nodes["power-value"].innerHTML =
      `${Math.round(s.throttle * 100)}<span>%</span>`;
    [...this.nodes["engine-bars"].children].forEach((e, i) =>
      e.classList.toggle("active", i < s.throttle * 12),
    );
    this.text("stabilizer-value", g.stabilizer ? "ON" : "OFF");
    this.nodes["stabilizer-button"].classList.toggle("off", !g.stabilizer);
    this.nodes["touch-stab"].style.color = g.stabilizer
      ? "var(--green)"
      : "var(--muted)";
    this.nodes["touch-stab"].querySelector(".state-dot").style.opacity =
      g.stabilizer ? 1 : 0.2;
    this.text("warp-value", g.warp + "×");
    this.nodes["credits-value"].innerHTML =
      number(g.credits) + " <small>¤</small>";
    this.text("score-value", String(g.score).padStart(5, "0"));
    this.text("best-label", "BEST " + String(g.best).padStart(5, "0"));
    this.text("zoom-label", (g.renderer?.camera.scale || 1).toFixed(2) + "×");
    this.text(
      "heading-value",
      String(Math.round(((s.a * 180) / Math.PI + 90 + 360) % 360)).padStart(
        3,
        "0",
      ) + "°",
    );
    this.text(
      "ship-state",
      s.landed
        ? "SURFACE / SECURE"
        : g.autopilot
          ? "RENDEZVOUS PILOT"
          : g.hazard
            ? g.hazard.toUpperCase()
            : "FREE FLIGHT",
    );
    this.nodes["station-button"].hidden = !s.landed;
    this.nodes["station-button"].style.display = s.landed ? "flex" : "none";
    if (s.landed)
      this.nodes["station-button"].querySelector("span").textContent =
        `Open ${g.universe.get(s.landed.bodyId).name} station`;
    this.text("comms-speaker", g.message.speaker);
    this.text("comms-text", g.message.text);
    this.nodes.comms.style.opacity = g.clock < g.message.until ? 1 : 0;
    this.nodes.comms.style.pointerEvents =
      g.clock < g.message.until ? "auto" : "none";
    this.text(
      "journey-region",
      (g.system.mood || "The near reach").toUpperCase(),
    );
    this.text(
      "journey-description",
      g.system.index === 0
        ? "A small ship. A moving universe."
        : `Sector ${g.system.index + 1}. The dark gets a little deeper.`,
    );
    this.director();
  }
  director() {
    const g = this.g,
      s = g.ship,
      r = g.ref,
      target = g.target,
      tp = g.universe.state(target, g.time),
      distance = Math.max(
        0,
        Math.hypot(tp.x - s.x, tp.y - s.y) - target.radius,
      ),
      relSpeed = Math.hypot(s.vx - tp.vx, s.vy - tp.vy),
      hit = g.prediction.impact,
      eta = hit ? hit.time - (g.time - g.predictionAt) : Infinity;
    let mode, text, label, value;
    if (s.landed) {
      mode = "Ready when you are.";
      text =
        innerWidth <= 700
          ? "Hold THRUST for 2 seconds, then coast. Turn with ↶ / ↷."
          : "Hold Space for 2 seconds, then coast. Turn with ← / →. The sky is yours.";
      label = "SURFACE STATUS";
      value = "LANDED · SECURE";
    } else if (s.fuel < 1) {
      mode = "Quiet engine. Keep flying.";
      text =
        "You still have RCS. Open the star chart to release your reserve canister.";
      label = "RESERVE CANISTER";
      value = g.reserves.has(g.system.index)
        ? "EMPTY · COAST TO A STATION"
        : "30 FUEL · AVAILABLE";
    } else if (g.hazard) {
      mode =
        g.hazard === "Stellar heat"
          ? "A little too much sun."
          : g.hazard === "Debris belt"
            ? "Mind the old mining rings."
            : "Radiation exposure.";
      text =
        "Burn away from the hazard. Ceramic skin reduces environmental damage.";
      label = "EXPOSURE";
      value = g.hazard.toUpperCase();
    } else if (g.autopilot) {
      mode = "The computer has the ship.";
      text =
        "Rendezvous pilot engaged. Turn or thrust to take over. Watch terrain and fuel.";
      label = "PILOT DESTINATION";
      value = target.name.toUpperCase();
    } else if (hit && eta < 15) {
      mode = hit.rating === "safe" ? "Easy does it." : "Time to slow down.";
      text =
        hit.rating === "safe"
          ? "Your coast predicts a safe touchdown. Keep the nose away from the surface."
          : innerWidth <= 700
            ? "Hold RETRO, then THRUST to brake. Before landing, turn the nose away from the surface."
            : "Hold ↓, then Space to brake. Before landing, turn the nose away from the surface.";
      label = `${hit.body.name.toUpperCase()} · ${Math.max(0, eta).toFixed(1)}s TO SURFACE`;
      value = `${Math.round(hit.speed)} m/s · ${hit.rating.toUpperCase()}`;
    } else if (
      g.mission.type === "scan" &&
      target.id === g.mission.bodyId &&
      distance < 200
    ) {
      mode =
        g.mission.progress > 0
          ? "Listening to the relay."
          : "Bring the signal closer.";
      text =
        "Pass within 95 m of the surface, below 65 m/s. Hold the signal for 2.2 seconds.";
      label = "SURVEY LINK";
      value =
        Math.round(g.mission.progress * 100) +
        "% · " +
        Math.round(relSpeed) +
        " m/s RELATIVE";
    } else if (
      g.mission.type === "orbit" &&
      target.id === g.mission.bodyId &&
      distance < 300
    ) {
      const band = orbitBand(target);
      mode = "Find the sideways fall.";
      text = `Stay ${Math.ceil(band.min)}–${Math.floor(band.max)} m up. Keep vertical speed below 9 m/s and match the circular speed.`;
      label = "CIRCULAR SPEED / PROGRESS";
      value = `${Math.round(Math.sqrt(target.mu / (distance + target.radius)))} m/s / ${Math.round(g.mission.progress * 100)}%`;
    } else if (r.altitude < 55 && r.radialSpeed >= 0) {
      mode = "Clear the surface.";
      text =
        "Build a little height, then turn toward the orange target. Short burns go a long way.";
      label = "VERTICAL SPEED";
      value = `+${r.radialSpeed.toFixed(1)} m/s · CLIMBING`;
    } else if (distance < 300) {
      mode = "Arrive with less hurry.";
      text =
        innerWidth <= 700
          ? "Hold RETRO to face against your motion. Burn to slow down. Coast between corrections."
          : "Hold ↓ to face against your motion. Burn to slow down. Coast between corrections.";
      label = "TARGET RELATIVE SPEED";
      value = `${Math.round(relSpeed)} m/s · ${distanceText(distance)}`;
    } else {
      mode = "Let gravity do some work.";
      text =
        "The dashed line is your coast path. The orange line follows the local body. Burn, then watch.";
      label = "CLOSEST PREDICTED PASS";
      value = g.prediction.closest
        ? `${distanceText(Math.max(0, g.prediction.closest.distance))} IN ${Math.max(0, Math.round(g.prediction.closest.time - (g.time - g.predictionAt)))}s`
        : "NO ENCOUNTER YET";
    }
    this.text("director-mode", mode);
    this.text("director-text", text);
    this.text("director-label", label);
    this.text("director-value", value);
    this.text("director-code", String(g.completed + 1).padStart(2, "0"));
    const alert = this.nodes["impact-alert"];
    if (hit && !s.landed && eta > 0 && eta < 7 && hit.rating !== "safe") {
      alert.textContent = `${hit.rating === "fatal" ? "△ BRAKE NOW" : "△ ROUGH APPROACH"} · ${hit.body.name.toUpperCase()} · ${eta.toFixed(1)}s · ${Math.round(hit.speed)} m/s`;
      alert.classList.add("imminent");
    } else if (g.hazard) {
      alert.textContent = "△ " + g.hazard.toUpperCase() + " · HULL EXPOSURE";
      alert.classList.add("imminent");
    } else {
      alert.textContent = "";
      alert.classList.remove("imminent");
    }
  }
  header(kicker, title) {
    return `<div class="modal-header"><div><div class="modal-kicker">${kicker}</div><h2 id="modal-title">${title}</h2></div><button class="modal-close" data-action="close" aria-label="Close menu">${icon("close")}</button></div>`;
  }
  open(type) {
    const g = this.g;
    if (type === "station" && !g.ship.landed) return;
    g.modal = type;
    g.input = {};
    g.ship.throttle = 0;
    document
      .querySelectorAll(".holding")
      .forEach((n) => n.classList.remove("holding"));
    this.layer.hidden = false;
    this.modal.className = "modal" + (type === "end" ? " end-modal" : "");
    if (type === "pause") this.pause();
    if (type === "map") this.map();
    if (type === "station") this.station();
    if (type === "end") this.end();
    if (type === "abandon") this.abandon();
    this.bindModal();
    const focus =
      this.modal.querySelector("[data-autofocus]") ||
      this.modal.querySelector("button");
    focus?.focus({ preventScroll: true });
  }
  close() {
    if (this.g.ended) return;
    this.layer.hidden = true;
    this.g.modal = null;
    this.g.input = {};
    this.g.lastPrediction = -10;
    document.activeElement?.blur();
  }
  pause() {
    const g = this.g;
    this.modal.innerHTML =
      this.header("FLIGHT COMPUTER / SIMULATION PAUSED", "A moment of quiet.") +
      `<p class="modal-subtitle">Your ship is safe while this menu is open. Take a breath, check the controls, then find your way.</p><div class="menu-actions"><button class="primary-button" data-action="close" data-autofocus>Resume flight ${icon("arrow")}</button><button class="secondary-button" data-action="sound">${icon("volume")} Sound ${g.audio.enabled ? "on" : "off"}</button><button class="secondary-button" data-action="map">${icon("map")} Star chart</button>${g.ship.upgrades.computer ? `<button class="secondary-button" data-action="pilot">Rendezvous pilot: ${g.autopilot ? "ON" : "OFF"}</button>` : ""}</div>
    <div class="modal-section-label">YOUR FLIGHT MANUAL</div><div class="controls-grid">${controls.map(([name, key, touch]) => `<div class="control-row"><span>${name}${matchMedia("(pointer:coarse)").matches ? `<small class="muted" style="display:block;margin-top:5px;font-size:9px">${touch}</small>` : ""}</span><kbd>${key}</kbd></div>`).join("")}<div class="control-row"><span>Rendezvous pilot · upgrade required</span><kbd>A / menu</kbd></div></div>
    <div class="manual-tips"><div><h3>01 / Fly the small burns.</h3><p>Thrust builds while held and cuts on release. RCS turns your ship; the stabilizer stops rotation after you release. Prograde and retrograde use the named local frame.</p></div><div><h3>02 / Read the future.</h3><p>Mint dashes predict your coast in the star’s frame. Orange traces your motion around the strongest body. Marked impacts include arrival time, speed and landing safety, including your spin and stabilizer.</p></div><div><h3>03 / Land like you mean it.</h3><p>Approach below 19 m/s with your nose away from the surface. Verdant allows 24 m/s. Hold retrograde and thrust to brake, then point outward. Enter opens any landed station.</p></div></div>
    <div class="reserve-row"><div><strong>Emergency reserve</strong><p>30 fuel once per sector. Costs 60 credits; a shortfall is paid from your next mission.</p></div><button class="secondary-button" data-action="reserve" ${g.reserves.has(g.system.index) || g.ship.fuel > g.fuelCapacity - 10 ? "disabled" : ""}>${g.reserves.has(g.system.index) ? "Used" : "Release"}</button></div>
    <div class="modal-bottom"><span>ESCAPE-V / ${String(g.seed).padStart(9, "0")}<br>Menus: arrows to choose · Enter to select · Esc to return</span><button class="text-button danger" data-action="abandon">Abandon this run</button></div>`;
  }
  map() {
    const g = this.g,
      system = g.system;
    const bodies = [...system.bodies];
    if (system.index > 0)
      bodies.push(g.universe.systems.get(system.index - 1).home);
    bodies.push(g.universe.systems.get(system.index + 1).star);
    this.modal.innerHTML =
      this.header(
        `DEEP SKY ATLAS / SECTOR ${String(system.index + 1).padStart(2, "0")}`,
        system.name,
      ) +
      `<p class="modal-subtitle">Every orbit is moving. Pick a destination, or follow a courier contract. Time pauses while you plan.</p><div class="map-layout"><div class="chart-wrap"><div class="chart-tabs"><button data-action="chart-local" class="${this.chartMode !== "route" ? "selected" : ""}">Local orbits</button><button data-action="chart-route" class="${this.chartMode === "route" ? "selected" : ""}">Outer route ↗</button></div><canvas id="chart-canvas" aria-label="Map of the current star system"></canvas><div class="chart-caption"><span>${this.chartMode === "route" ? "NEIGHBORING SYSTEMS" : "LOCAL SYSTEM / TRUE ORBITS"}</span><span>+ YOU</span></div></div><div class="target-list">${bodies
        .map((b) => {
          const p = g.universe.state(b, g.time),
            d = Math.hypot(g.ship.x - p.x, g.ship.y - p.y) - b.radius,
            external = b.system !== system.index;
          return `<button class="target-row ${b.id === g.targetId ? "selected" : ""}" data-target="${b.id}" ${b.id === g.targetId ? "data-autofocus" : ""}><span class="planet-dot" style="background:${b.color}"></span><span class="target-row-main"><strong>${external ? "↗ " + g.universe.systems.get(b.system).name : b.name}${g.missions.some((m) => m.bodyId === b.id) ? '<span class="mission-dot">◆</span>' : ""}</strong><small>${external ? "Sector " + (b.system + 1) + " · " + (b.system > system.index ? "Outward frontier" : "Familiar skies") : b.kind === "star" ? "Star · heat hazard · " + b.mass : b.services.join(" · ") + " · " + b.mass + (b.mu / (b.radius + 5) ** 2 > g.thrust ? " · HIGH GRAVITY" : b.hazard ? " · " + b.hazard : "")}</small></span><span>${distanceText(d)}</span></button>`;
        })
        .join(
          "",
        )}</div></div><div class="modal-section-label">COURIER CONTRACTS / PICK YOUR NEXT ROUTE</div><div class="contracts">${g.missions
        .map((m, i) => {
          const b = g.universe.get(m.bodyId),
            p = g.universe.state(b, g.time),
            d = Math.hypot(g.ship.x - p.x, g.ship.y - p.y) - b.radius;
          return `<button class="contract ${i === g.missionIndex ? "active" : ""}" data-mission="${i}"><small>${String(i + 1).padStart(2, "0")} / ${m.type.toUpperCase()}</small><strong>${m.title}</strong><p>${g.missionDescription(m)}</p><span>${distanceText(d)} &nbsp; · &nbsp; +${m.reward} ¤</span></button>`;
        })
        .join(
          "",
        )}</div><div class="reserve-row"><div><strong>${g.ship.upgrades.computer ? "Rendezvous pilot" : "The open dark is always there."}</strong><p>${g.ship.upgrades.computer ? "Uses your RCS, engine and fuel. Manual flight controls disengage it." : "New systems unfold to the right of your star chart. Carry fuel for braking."}</p></div>${g.ship.upgrades.computer ? `<button class="secondary-button" data-action="pilot">${g.autopilot ? "Disengage" : "Engage"} pilot</button>` : ""}</div><div class="modal-bottom"><span>Score counts every credit earned from missions.<br>Known routes stay the same as your ship improves.</span><button class="secondary-button" data-action="reserve" ${g.reserves.has(g.system.index) || g.ship.fuel > g.fuelCapacity - 10 ? "disabled" : ""}>${g.reserves.has(g.system.index) ? "Reserve used" : "Reserve · +30 fuel"}</button></div>`;
  }
  station() {
    const g = this.g,
      s = g.ship,
      b = g.universe.get(s.landed.bodyId),
      fuel = Math.min(g.fuelCapacity - s.fuel, Math.floor(g.credits / 1.1)),
      hull = Math.min(100 - s.hull, Math.floor(g.credits / 1.5)),
      fuelCost = Math.ceil(fuel * 1.1),
      hullCost = Math.ceil(hull * 1.5);
    this.modal.innerHTML =
      this.header("COURIER NETWORK / SURFACE SERVICES", b.name + " station") +
      `<div class="station-intro"><p class="modal-subtitle">${b.description}<br>Your ship is secured. Stay as long as you like.</p><div class="station-balance">${number(g.credits)} ¤<small>AVAILABLE CREDITS</small></div></div><div class="service-grid"><div class="service-card"><div><h3>Fill the tanks</h3><p>${Math.ceil(s.fuel)} / ${g.fuelCapacity} fuel · 1.1 ¤ per unit</p></div><button class="primary-button" data-action="fuel" ${fuel < 0.1 ? "disabled" : ""}>${fuel < 0.1 ? (s.fuel >= g.fuelCapacity - 0.1 ? "Tanks full" : "No credits") : `+${Math.round(fuel)} · ${fuelCost} ¤`}</button></div><div class="service-card"><div><h3>Patch the hull</h3><p>${Math.ceil(s.hull)}% integrity · 1.5 ¤ per point</p></div><button class="primary-button" data-action="repair" ${hull < 0.1 ? "disabled" : ""}>${hull < 0.1 ? (s.hull >= 99.9 ? "Hull intact" : "No credits") : `+${Math.round(hull)} · ${hullCost} ¤`}</button></div></div>` +
      (b.outfitter
        ? `<div class="modal-section-label">THE OUTFITTER / MAKE THIS SHIP YOURS</div><div class="upgrade-grid">${b.outfitter.map((id) => this.upgradeCard(id, true)).join("")}</div>`
        : '<div class="check-line">Fuel and repairs available. The nearest outfitter is marked on your star chart.</div>') +
      (Object.entries(s.upgrades).some(
        ([id, l]) => l > 0 && !b.outfitter?.includes(id),
      )
        ? `<div class="modal-section-label">YOUR EQUIPMENT / SELL IN A PINCH</div><div class="upgrade-grid">${Object.entries(
            s.upgrades,
          )
            .filter(([id, l]) => l > 0 && !b.outfitter?.includes(id))
            .map(([id]) => this.upgradeCard(id, false))
            .join("")}</div>`
        : "") +
      `<div class="modal-bottom"><span>Equipment sells for 65% of its last purchase price.<br>Tank sales discard fuel above the new capacity.</span><button class="primary-button" data-action="close">Back to the ship ${icon("arrow")}</button></div>`;
  }
  upgradeCard(id, available) {
    const g = this.g,
      u = UPGRADES[id],
      level = g.ship.upgrades[id] || 0,
      cost = Math.round(u.price * (1 + level * 0.65)),
      sell = Math.floor(Math.round(u.price * (1 + (level - 1) * 0.65)) * 0.65);
    return `<div class="upgrade-card"><div><span class="upgrade-icon">${u.icon}</span><span class="upgrade-level">${level ? "FITTED " + level + "/" + u.max : "NOT FITTED"}</span></div><h3>${u.name}</h3><p>${u.description}</p>${available ? `<button class="secondary-button" data-buy="${id}" ${level >= u.max || g.credits < cost ? "disabled" : ""}>${level >= u.max ? "Fully upgraded" : `${level ? "Improve" : "Install"} · ${cost} ¤`}</button>` : ""}${level ? `<button class="sell" data-sell="${id}">Sell level · +${sell} ¤</button>` : ""}</div>`;
  }
  end() {
    const g = this.g;
    this.modal.innerHTML = `<div class="end-insignia">${icon("ship")}</div><div class="modal-kicker">KESTREL 01 / SIGNAL LOST</div><h2 id="modal-title">The sky goes quiet.</h2><p class="modal-subtitle">${g.deathReason}<br>Somewhere, another little ship is waiting.</p><div class="end-score">${number(g.score)}</div><div class="end-score-label">MISSION CREDITS EARNED ${g.score >= g.best && g.score > 0 ? " / PERSONAL BEST" : ""}</div><div class="end-stats"><div><b>${g.completed}</b>DELIVERIES & DISCOVERIES</div><div><b>${g.visited.size}</b>SYSTEMS VISITED</div><div><b>${number(g.best)}</b>BEST SCORE</div></div><button class="primary-button" data-action="new-run" data-autofocus>Launch a new run ${icon("arrow")}</button><p class="modal-subtitle" style="font-size:10px;margin:21px 0 0">New skies. New routes. Same stubborn little ship.</p>`;
  }
  abandon() {
    this.modal.innerHTML =
      this.header("FLIGHT COMPUTER / END THIS RUN", "Leave the ship?") +
      `<p class="modal-subtitle">This ends the current run. Your best score is already saved. You can also keep coasting, dock for repairs, or release the emergency reserve from the chart.</p><div class="menu-actions"><button class="primary-button" data-action="close" data-autofocus>Keep flying</button><button class="secondary-button" data-action="confirm-abandon">End this run</button></div>`;
  }
  bindModal() {
    const g = this.g;
    this.modal.querySelectorAll("[data-action]").forEach(
      (n) =>
        (n.onclick = () => {
          g.audio.unlock();
          const a = n.dataset.action;
          if (a === "close") {
            this.close();
            return;
          }
          if (a === "new-run") {
            g.newRun();
            return;
          }
          if (a === "chart-local" || a === "chart-route") {
            this.chartMode = a === "chart-route" ? "route" : "local";
            this.open("map");
            return;
          }
          if (a === "sound") {
            g.audio.enabled = !g.audio.enabled;
            try {
              localStorage.setItem(
                "escape-v-sound",
                g.audio.enabled ? "on" : "off",
              );
            } catch {}
            this.open("pause");
            return;
          }
          if (a === "pilot") {
            g.togglePilot();
            this.open(g.modal);
            return;
          }
          if (a === "confirm-abandon") {
            g.endRun("You left a final beacon and signed off.");
            return;
          }
          if (a === "reserve") {
            g.emergencyFuel();
            this.open(g.modal);
            return;
          }
          if (a === "fuel") {
            const amount = Math.min(
              g.fuelCapacity - g.ship.fuel,
              Math.floor(g.credits / 1.1),
            );
            g.ship.fuel += amount;
            g.credits -= Math.ceil(amount * 1.1);
            g.audio.ping();
            this.open("station");
            return;
          }
          if (a === "repair") {
            const amount = Math.min(
              100 - g.ship.hull,
              Math.floor(g.credits / 1.5),
            );
            g.ship.hull += amount;
            g.credits -= Math.ceil(amount * 1.5);
            g.audio.ping();
            this.open("station");
            return;
          }
          this.open(a);
        }),
    );
    this.modal.querySelectorAll("[data-target]").forEach(
      (n) =>
        (n.onclick = () => {
          g.selectTarget(n.dataset.target);
          this.close();
        }),
    );
    this.modal.querySelectorAll("[data-mission]").forEach(
      (n) =>
        (n.onclick = () => {
          g.missionIndex = Number(n.dataset.mission);
          g.selectTarget(g.mission.bodyId);
          this.close();
        }),
    );
    this.modal.querySelectorAll("[data-buy]").forEach(
      (n) =>
        (n.onclick = () => {
          const id = n.dataset.buy,
            u = UPGRADES[id],
            level = g.ship.upgrades[id] || 0,
            cost = Math.round(u.price * (1 + level * 0.65));
          if (g.credits >= cost && level < u.max) {
            g.credits -= cost;
            g.ship.upgrades[id] = level + 1;
            if (id === "tank") g.ship.fuel += 40;
            g.notify(
              "THE OUTFITTER",
              `${u.name} installed. Go put it to work.`,
            );
            g.audio.ping();
            this.open("station");
          }
        }),
    );
    this.modal.querySelectorAll("[data-sell]").forEach(
      (n) =>
        (n.onclick = () => {
          const id = n.dataset.sell,
            u = UPGRADES[id],
            level = g.ship.upgrades[id] || 0;
          if (level > 0) {
            g.credits += Math.floor(
              Math.round(u.price * (1 + (level - 1) * 0.65)) * 0.65,
            );
            g.ship.upgrades[id] = level - 1;
            g.ship.fuel = Math.min(g.ship.fuel, g.fuelCapacity);
            if (id === "computer") g.autopilot = false;
            g.audio.ping();
            this.open("station");
          }
        }),
    );
  }
  menuKey(key) {
    if (this.g.ended) return;
    if (key === "t" && !this.g.ended) {
      if (this.g.modal === "map") this.close();
      else this.open("map");
      return;
    }
    if (key === "s" && !this.g.ended) {
      this.g.toggleStabilizer();
      return;
    }
    if (key === "Tab" && !this.g.ended) {
      this.g.nextMission();
      if (this.g.modal === "map") this.open("map");
      return;
    }
    const buttons = [...this.modal.querySelectorAll("button:not(:disabled)")];
    const index = buttons.indexOf(document.activeElement);
    if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(key)) {
      const direction = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
      buttons[(index + direction + buttons.length) % buttons.length]?.focus();
    }
    if (key === "Enter") document.activeElement?.click();
  }
}
