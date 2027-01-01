import { UPGRADES } from "./game.js";
import { clamp, formatDistance, TAU } from "./util.js";

const $ = (id) => document.getElementById(id);
const DIST = (d) => formatDistance(Math.max(0, d));

export class UI {
  constructor(game, renderer, audio) {
    this.game = game;
    this.renderer = renderer;
    this.audio = audio;
    this.lastModal = undefined;
    this.mapTab = "contracts";
    this.mapScope = "local";
    this.mapSelection = { kind: "mission", index: 0 };
    this.mapHits = [];
    this.ids = [
      "missionType",
      "missionReward",
      "missionTitle",
      "missionDetail",
      "scanTrack",
      "scanFill",
      "systemName",
      "referenceName",
      "speedValue",
      "speedRef",
      "altitudeValue",
      "nearestValue",
      "influenceValue",
      "landingLimit",
      "targetName",
      "targetDistance",
      "targetApproach",
      "targetEncounter",
      "targetBrake",
      "targetMass",
      "fuelValue",
      "fuelFill",
      "hullValue",
      "hullFill",
      "engineValue",
      "stabValue",
      "moneyValue",
      "scoreValue",
      "zoomValue",
      "notice",
      "noticeText",
      "noticeMark",
      "modalOverlay",
      "titlePanel",
      "gameoverPanel",
      "pausePanel",
      "mapPanel",
      "stationPanel",
      "touchStabilizer",
      "touchStation",
    ];
    this.el = Object.fromEntries(this.ids.map((id) => [id, $(id)]));
    $("powerTicks").innerHTML = "<i></i>";
    this.powerFill = $("powerTicks").firstChild;
    this.bind();
    this.syncModal(true);
    this.update({ warp: false });
  }

  bind() {
    const g = this.game;
    $("startButton").onclick = () => {
      this.audio.unlock();
      g.begin();
      this.syncModal(true);
    };
    $("newRunButton").onclick = () => {
      this.audio.unlock();
      g.startNew(true);
      this.renderer.reseed();
      this.syncModal(true);
    };
    $("mapTop").onclick = () => this.toggleMap();
    $("pauseTop").onclick = () => this.togglePause();
    $("resumeButton").onclick = () => {
      g.modal = null;
      this.syncModal(true);
    };
    $("soundButton").onclick = () => {
      this.audio.unlock();
      g.toggleSound();
      this.audio.update();
      this.syncSound();
    };
    $("rescueButton").onclick = () => {
      if (g.rescue()) {
        this.syncModal(true);
      }
    };
    $("dismissNotice").onclick = () => {
      g.notice = null;
      this.el.notice.classList.add("hidden");
    };
    document.querySelectorAll("[data-close]").forEach(
      (button) =>
        (button.onclick = () => {
          g.modal = null;
          this.syncModal(true);
        }),
    );
    $("localMapButton").onclick = () => {
      this.mapScope = "local";
      this.syncMapButtons();
    };
    $("universeMapButton").onclick = () => {
      this.mapScope = "universe";
      this.syncMapButtons();
    };
    $("contractsTab").onclick = () => {
      this.mapTab = "contracts";
      this.mapSelection = { kind: "mission", index: g.missionIndex };
      this.renderMapList();
      this.syncMapButtons();
    };
    $("placesTab").onclick = () => {
      this.mapTab = "places";
      this.mapSelection = { kind: "place", id: g.targetId };
      this.renderMapList();
      this.syncMapButtons();
    };
    $("mapList").addEventListener("click", (e) => {
      const row = e.target.closest(".map-row");
      if (!row) return;
      this.mapSelection =
        row.dataset.mission !== undefined
          ? { kind: "mission", index: Number(row.dataset.mission) }
          : { kind: "place", id: row.dataset.place };
      this.renderMapList();
      this.updateSelection();
    });
    $("setCourseButton").onclick = () => this.commitCourse();
    $("mapCanvas").addEventListener("pointerdown", (e) => {
      const rect = $("mapCanvas").getBoundingClientRect(),
        x = e.clientX - rect.left,
        y = e.clientY - rect.top;
      const hit = this.mapHits
        .filter((p) => Math.hypot(x - p.x, y - p.y) < 15)
        .sort(
          (a, b) => Math.hypot(x - a.x, y - a.y) - Math.hypot(x - b.x, y - b.y),
        )[0];
      if (!hit) return;
      const missionIndex = g.contracts.findIndex((m) => m.bodyId === hit.id);
      this.mapSelection =
        missionIndex >= 0
          ? { kind: "mission", index: missionIndex }
          : { kind: "place", id: hit.id };
      this.mapTab = missionIndex >= 0 ? "contracts" : "places";
      this.renderMapList();
      this.syncMapButtons();
    });
    $("buyFuelButton").onclick = () => {
      g.buyFuel();
      this.renderStation();
    };
    $("repairButton").onclick = () => {
      g.repair();
      this.renderStation();
    };
    $("upgradeGrid").addEventListener("click", (e) => {
      const buy = e.target.closest("[data-buy]"),
        sell = e.target.closest("[data-sell]");
      if (buy) g.buyUpgrade(buy.dataset.buy);
      if (sell) g.sellUpgrade(sell.dataset.sell);
      if (buy || sell) this.renderStation();
    });
  }

  toggleMap() {
    const g = this.game;
    if (!g.started || g.over) return;
    g.modal = g.modal === "map" ? null : "map";
    this.syncModal(true);
  }
  togglePause() {
    const g = this.game;
    if (!g.started || g.over) return;
    g.modal = g.modal === "pause" ? null : "pause";
    this.syncModal(true);
  }
  command(action) {
    const g = this.game;
    if (action === "map") this.toggleMap();
    else if (action === "pause") this.togglePause();
    else if (action === "station") {
      if (g.openStation()) this.syncModal(true);
      else
        g.notify("DOCKING · Land at a body to open port services", "info", 3);
    } else if (action === "stabilizer") {
      g.ship.stabilizer = !g.ship.stabilizer;
      g.notify(
        `STABILIZER ${g.ship.stabilizer ? "ON · rotation damping" : "OFF · free rotation"}`,
        "info",
        2,
      );
    } else if (action === "next") g.nextTarget();
  }

  syncModal(force = false) {
    const g = this.game,
      modal = g.modal;
    if (!force && modal === this.lastModal) return;
    this.lastModal = modal;
    this.el.modalOverlay.classList.toggle("active", !!modal);
    document.body.classList.toggle("modal-open", !!modal);
    for (const name of ["title", "gameover", "pause", "map", "station"])
      this.el[`${name}Panel`].classList.toggle("hidden", modal !== name);
    if (modal === "title") $("titleBest").textContent = `BEST SCORE ${g.best}`;
    if (modal === "gameover") {
      $("endReason").textContent = g.endReason || "SHIP LOST";
      $("endScore").textContent = g.score;
      $("endBest").textContent = g.best;
      $("endLandings").textContent = g.landings;
      $("endSystems").textContent = g.systemsVisited.size;
      $("newBest").classList.toggle(
        "hidden",
        !(g.score > 0 && g.score >= g.best),
      );
      $("newRunButton").blur();
    }
    if (modal === "pause") {
      this.syncSound();
      $("pauseLandingLimit").textContent = g.safeLanding.toFixed(1);
    }
    if (modal === "map") {
      this.mapTab = g.placeTarget ? "places" : "contracts";
      this.mapSelection = g.placeTarget
        ? { kind: "place", id: g.placeTarget }
        : { kind: "mission", index: g.missionIndex };
      this.mapScope =
        g.targetBody &&
        g.targetBody.system !== g.universe.nearestSystem(g.ship).index
          ? "universe"
          : "local";
      this.renderMapList();
      this.syncMapButtons();
    }
    if (modal === "station") {
      this.renderStation();
      setTimeout(() => $("buyFuelButton").focus({ preventScroll: true }), 0);
    }
  }

  syncSound() {
    $("soundButton").innerHTML =
      `SOUND <b>${this.game.sound ? "ON" : "OFF"}</b>`;
  }

  update(input) {
    const g = this.game,
      e = this.el,
      ship = g.ship;
    this.syncModal();
    const mission = g.mission,
      target = g.targetBody,
      targetState = g.targetState();
    e.missionType.textContent = mission
      ? `CONTRACT ${String(g.stage + 1).padStart(2, "0")} / ${mission.type}`
      : "FREE COURSE / CONTRACT WAITING";
    e.missionReward.textContent = mission
      ? `${mission.reward} CR`
      : "EXPLORATION";
    e.missionTitle.textContent = mission
      ? mission.title
      : `Course: ${target?.name || "Unknown"}`;
    e.missionDetail.textContent = mission
      ? mission.detail
      : `${g.contracts[g.missionIndex]?.title || "Contract"} remains available`;
    e.scanTrack.classList.toggle(
      "hidden",
      mission?.type !== "SURVEY" || !(mission.scan > 0),
    );
    if (mission?.type === "SURVEY")
      e.scanFill.style.width = `${clamp((mission.scan / 3) * 100, 0, 100)}%`;
    const system = g.universe.nearestSystem(ship);
    e.systemName.textContent = system.name.toUpperCase();
    e.referenceName.textContent = system.star.name.toUpperCase();
    const nearest = g.gravity?.nearest,
      influence = g.gravity?.strongest;
    const ref = influence?.state || this.bodyState(system.star.id);
    const speed = ref
      ? Math.hypot(ship.vx - ref.vx, ship.vy - ref.vy)
      : Math.hypot(ship.vx, ship.vy);
    e.speedValue.textContent = speed.toFixed(1);
    e.speedRef.textContent = ship.landed
      ? "SURFACE REL"
      : `${influence?.body.name.toUpperCase() || "SYSTEM"} REL`;
    e.altitudeValue.textContent = nearest
      ? formatDistance(Math.max(0, nearest.altitude - 1.35))
      : "—";
    e.nearestValue.textContent = nearest?.body.name.toUpperCase() || "—";
    e.influenceValue.textContent = influence
      ? `${influence.body.name.toUpperCase()} · ${influence.acceleration.toFixed(2)}`
      : "—";
    e.landingLimit.textContent = `${g.safeLanding.toFixed(1)} km/s`;
    if (target && targetState) {
      const dx = targetState.x - ship.x,
        dy = targetState.y - ship.y,
        d = Math.hypot(dx, dy);
      const closing = d
        ? ((ship.vx - targetState.vx) * dx + (ship.vy - targetState.vy) * dy) /
          d
        : 0;
      e.targetName.textContent = target.name.toUpperCase();
      e.targetDistance.innerHTML = `${formatDistance(Math.max(0, d - target.radius)).replace(" ", " <small>")}</small>`;
      e.targetApproach.textContent = `${Math.abs(closing).toFixed(1)} km/s ${closing >= 0 ? "closing" : "opening"}`;
      e.targetMass.textContent = `MASS ${target.mu.toLocaleString()} · ${target.kind.toUpperCase()}${target.ring ? " · DEBRIS RING" : ""}`;
      const closest = g.prediction?.closest;
      e.targetEncounter.textContent = closest
        ? `T+${closest.time.toFixed(0)}s · closest ${formatDistance(closest.distance)}`
        : "Forecast finding encounter…";
      const stopDistance =
        closing > 0 ? (closing * closing) / (2 * ship.thrust) : 0;
      if (g.prediction?.impact?.body.id === target.id) {
        const impact = g.prediction.impact;
        const remaining = Math.max(0, impact.duration - g.time);
        e.targetBrake.textContent = `CONTACT T−${remaining.toFixed(1)}s · ${impact.speed.toFixed(1)} km/s`;
        e.targetBrake.style.color =
          impact.speed <= g.safeLanding ? "" : "var(--red)";
      } else if (closing > 0.3 && d < stopDistance * 1.8 + target.radius + 16) {
        e.targetBrake.textContent = `BRAKE NOW · ↓ + SPACE · ${(closing / ship.thrust).toFixed(1)}s`;
        e.targetBrake.style.color = "";
      } else {
        e.targetBrake.textContent = `BRAKE DIST ${formatDistance(stopDistance)} · TAB NEXT`;
        e.targetBrake.style.color = "";
      }
    }
    e.fuelValue.textContent = `${Math.ceil(ship.fuel)} / ${g.maxFuel}`;
    e.fuelFill.style.width = `${clamp((ship.fuel / g.maxFuel) * 100, 0, 100)}%`;
    e.hullValue.textContent = `${Math.ceil(ship.hull)} / ${g.maxHull}`;
    e.hullFill.style.width = `${clamp((ship.hull / g.maxHull) * 100, 0, 100)}%`;
    document
      .querySelector(".meter-block.fuel")
      .classList.toggle("empty", ship.fuel < 0.1);
    document
      .querySelector(".meter-block.hull")
      .classList.toggle("critical", ship.hull < g.maxHull * 0.25);
    e.engineValue.textContent =
      ship.landed && !ship.power
        ? "PAD SAFE"
        : ship.fuel <= 0
          ? "EMPTY"
          : ship.power > 0
            ? `${Math.round(ship.power * 100)}%`
            : "IDLE";
    this.powerFill.style.width = `${ship.power * 100}%`;
    e.stabValue.textContent = `SAS ${ship.stabilizer ? "ON" : "OFF"} · WARP ×${input.warp ? 8 : 1}${input.systemView ? " · SYSTEM" : ""}`;
    e.moneyValue.textContent = g.money.toLocaleString();
    e.scoreValue.textContent = g.score.toLocaleString();
    e.zoomValue.textContent = `ZOOM ${g.camera.zoom.toFixed(2)} · BEST ${g.best}`;
    e.touchStabilizer.classList.toggle("active", ship.stabilizer);
    e.touchStabilizer.innerHTML = `SAS<br><small>${ship.stabilizer ? "ON" : "OFF"}</small>`;
    e.touchStation.classList.toggle("active", !!ship.landed);
    const rescue = ship.fuel <= 0.05 && !ship.landed && g.strandedTime >= 5;
    $("rescueButton").classList.toggle("hidden", !rescue);
    if (g.notice && g.notice.until > performance.now() / 1000) {
      e.notice.classList.remove("hidden", "success", "danger");
      e.notice.classList.add(g.notice.type);
      e.noticeText.textContent = g.notice.text;
    } else e.notice.classList.add("hidden");
    if (g.modal === "map") this.drawMap();
  }

  bodyState(id) {
    return this.game.bodyState(id);
  }

  syncMapButtons() {
    $("localMapButton").classList.toggle("selected", this.mapScope === "local");
    $("universeMapButton").classList.toggle(
      "selected",
      this.mapScope === "universe",
    );
    $("contractsTab").classList.toggle("selected", this.mapTab === "contracts");
    $("placesTab").classList.toggle("selected", this.mapTab === "places");
    this.updateSelection();
    this.renderMapList();
  }

  renderMapList() {
    const g = this.game,
      list = $("mapList");
    if (this.mapTab === "contracts") {
      list.innerHTML = g.contracts
        .map((m, i) => {
          const body = g.universe.body(m.bodyId),
            p = g.bodyState(m.bodyId),
            d = Math.hypot(p.x - g.ship.x, p.y - g.ship.y);
          return `<button class="map-row ${this.mapSelection.kind === "mission" && this.mapSelection.index === i ? "selected" : ""}" data-mission="${i}"><span class="row-top"><span>${m.type} · ${g.universe.systems[body.system].name.toUpperCase()}</span><b>${m.reward} CR</b></span><strong>${m.title}</strong><small>${body.name} · ${DIST(d - body.radius)} · ${m.detail}</small></button>`;
        })
        .join("");
    } else {
      const bodies = [...g.universe.bodies.values()]
        .map((body) => {
          const p = g.bodyState(body.id);
          return { body, p, d: Math.hypot(p.x - g.ship.x, p.y - g.ship.y) };
        })
        .sort((a, b) => a.d - b.d);
      list.innerHTML = bodies
        .map(
          ({ body, p, d }) =>
            `<button class="map-row ${this.mapSelection.kind === "place" && this.mapSelection.id === body.id ? "selected" : ""}" data-place="${body.id}"><span class="row-top"><span>${body.kind.toUpperCase()} · ${g.universe.systems[body.system].name.toUpperCase()}</span><b>${DIST(d - body.radius)}</b></span><strong>${body.name}</strong><small>M ${body.mu.toLocaleString()} · ${body.description || body.kind}${body.ring ? " · DEBRIS RING" : ""}${body.upgrades ? " · SYSTEM STOCK" : ""}</small></button>`,
        )
        .join("");
    }
    this.updateSelection();
  }

  selectedBody() {
    return this.mapSelection.kind === "mission"
      ? this.game.universe.body(
          this.game.contracts[this.mapSelection.index]?.bodyId,
        )
      : this.game.universe.body(this.mapSelection.id);
  }

  updateSelection() {
    const g = this.game,
      body = this.selectedBody();
    if (!body) return;
    const p = g.bodyState(body.id),
      d = Math.hypot(p.x - g.ship.x, p.y - g.ship.y);
    const mission =
      this.mapSelection.kind === "mission"
        ? g.contracts[this.mapSelection.index]
        : null;
    $("selectionType").textContent = mission
      ? `${mission.type} CONTRACT · ${mission.reward} CR`
      : `${body.kind.toUpperCase()} · FREE COURSE`;
    $("selectionTitle").textContent = mission
      ? `${mission.title} — ${body.name}`
      : body.name;
    const stock = g.stockForBody(body);
    $("selectionDetail").textContent =
      `${DIST(d - body.radius)} · M ${body.mu.toLocaleString()} · ${body.description || ""}${body.ring ? " · DEBRIS RING" : ""}${body.kind === "star" ? "" : stock.length ? ` · SYSTEMS: ${stock.join(", ").toUpperCase()}` : " · FUEL & REPAIR ONLY"}`;
  }

  commitCourse() {
    if (this.mapSelection.kind === "mission")
      this.game.selectMission(this.mapSelection.index);
    else this.game.selectPlace(this.mapSelection.id);
    this.syncModal(true);
  }

  mapTransform() {
    const g = this.game,
      canvas = $("mapCanvas"),
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    const include = (p) => {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    };
    if (this.mapScope === "local") {
      const system = g.universe.nearestSystem(g.ship);
      include({
        x: system.x - system.radius * 1.02,
        y: system.y - system.radius * 0.7,
      });
      include({
        x: system.x + system.radius * 1.02,
        y: system.y + system.radius * 0.7,
      });
      include(g.ship);
    } else {
      for (const s of g.universe.systems) {
        include({ x: s.x - s.radius * 0.25, y: s.y - s.radius * 0.25 });
        include({ x: s.x + s.radius * 0.25, y: s.y + s.radius * 0.25 });
      }
      include(g.ship);
      const t = g.targetState();
      if (t) include(t);
    }
    const scale =
      Math.min(w / Math.max(1, maxX - minX), h / Math.max(1, maxY - minY)) *
      0.91;
    const cx = (minX + maxX) / 2,
      cy = (minY + maxY) / 2;
    return {
      w,
      h,
      scale,
      cx,
      cy,
      project: (p) => ({
        x: w / 2 + (p.x - cx) * scale,
        y: h / 2 - (p.y - cy) * scale,
      }),
    };
  }

  drawMap() {
    const g = this.game,
      canvas = $("mapCanvas"),
      ctx = canvas.getContext("2d"),
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(4,13,20,.6)";
    ctx.fillRect(0, 0, w, h);
    const view = this.mapTransform(),
      project = view.project;
    this.mapHits = [];
    ctx.strokeStyle = "rgba(119,231,220,.045)";
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 45) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 45) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    if (this.mapScope === "universe") {
      for (const s of g.universe.systems) {
        const p = project(s);
        ctx.strokeStyle = "rgba(119,231,220,.17)";
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(8, s.radius * view.scale * 0.25), 0, TAU);
        ctx.stroke();
        ctx.fillStyle = s.star.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, TAU);
        ctx.fill();
        ctx.fillStyle = "#859fa7";
        ctx.font = "9px var(--mono)";
        ctx.fillText(s.name, p.x + 10, p.y - 8);
        this.mapHits.push({ id: s.star.id, x: p.x, y: p.y });
      }
    } else {
      const system = g.universe.nearestSystem(g.ship),
        states = g.universe.sampleSystem(system, g.time);
      for (const b of system.bodies) {
        if (!b.orbit) continue;
        const parent = states.get(b.parentId),
          o = b.orbit;
        ctx.strokeStyle = "rgba(119,231,220,.14)";
        ctx.beginPath();
        for (let i = 0; i <= 80; i++) {
          const E = (i / 80) * TAU,
            lx = o.a * (Math.cos(E) - o.e),
            ly = o.a * Math.sqrt(1 - o.e * o.e) * Math.sin(E),
            co = Math.cos(o.node),
            si = Math.sin(o.node),
            p = project({
              x: parent.x + lx * co - ly * si,
              y: parent.y + lx * si + ly * co,
            });
          i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
        }
        ctx.stroke();
      }
      for (const b of system.bodies) {
        const p = project(states.get(b.id));
        this.drawMapBody(ctx, b, p, view.scale);
        this.mapHits.push({ id: b.id, x: p.x, y: p.y });
      }
    }
    const selected = this.selectedBody();
    if (selected) {
      const p = project(g.bodyState(selected.id));
      ctx.strokeStyle = "#ffb66e";
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - 8, p.y - 8, 16, 16);
      ctx.fillStyle = "#ffb66e";
      ctx.font = '10px "DejaVu Sans Mono",monospace';
      ctx.fillText(selected.name, p.x + 12, p.y - 10);
    }
    const ship = project(g.ship);
    ctx.fillStyle = "#77e7dc";
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-4, -4, 8, 8);
    ctx.restore();
    ctx.fillStyle = "#77e7dc";
    ctx.font = '9px "DejaVu Sans Mono",monospace';
    ctx.fillText("YOU", ship.x + 9, ship.y + 12);
  }

  drawMapBody(ctx, body, p, scale) {
    const selected = this.selectedBody()?.id === body.id,
      isMission = this.game.contracts.some((m) => m.bodyId === body.id),
      r = Math.max(2, Math.min(16, body.radius * scale));
    ctx.fillStyle = body.kind === "star" ? body.color : body.palette[1];
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fill();
    if (isMission) {
      ctx.strokeStyle = "#d2c7a2";
      ctx.strokeRect(p.x - r - 4, p.y - r - 4, (r + 4) * 2, (r + 4) * 2);
    }
    ctx.fillStyle = selected ? "#ffb66e" : "#8da7ac";
    ctx.font = '8px "DejaVu Sans Mono",monospace';
    ctx.fillText(body.name, p.x + r + 4, p.y + 3);
  }

  renderStation() {
    const g = this.game,
      body = g.universe.body(g.ship.landed);
    if (!body) return;
    $("stationEyebrow").textContent =
      `${body.upgrades ? "INDEPENDENT PORT" : "FIELD DEPOT"} / ${g.universe.systems[body.system].name.toUpperCase()}`;
    $("stationName").textContent =
      body.id === "s0-p0"
        ? "HAVEN SHIPYARD"
        : `${body.name.toUpperCase()} ${body.upgrades ? "PORT" : "DEPOT"}`;
    const greetings = [
      "“Back in one piece. That’s our favorite kind of customer.” — MARA",
      "“Gravity is free. Everything else is itemized.” — DOCK 4",
      "“No questions about the scorch marks. Fair is fair.” — PAX",
      "“The night shift saw your landing. The good kind of seeing.” — IO",
    ];
    $("stationGreeting").textContent =
      greetings[body.system % greetings.length];
    $("stationMoney").textContent = `${g.money} CR`;
    $("stationFuel").textContent =
      `${Math.ceil(g.ship.fuel)} / ${g.maxFuel} kg`;
    $("stationHull").textContent = `${Math.ceil(g.ship.hull)} / ${g.maxHull}`;
    const fuelCost = g.fuelCost(),
      repairCost = g.repairCost();
    $("buyFuelButton").innerHTML =
      `${fuelCost && g.money < fuelCost ? `BUY ${(Math.floor((g.money / 0.65) * 100) / 100).toFixed(1)} KG` : "FILL TANK"} <b>${fuelCost ? Math.min(fuelCost, g.money) + " CR" : "FULL"}</b>`;
    $("buyFuelButton").disabled = fuelCost === 0 || g.money <= 0;
    $("repairButton").innerHTML =
      `REPAIR HULL <b>${repairCost ? repairCost + " CR" : "FULL"}</b>`;
    $("repairButton").disabled = repairCost === 0 || g.money < repairCost;
    $("stockNotice").classList.toggle("hidden", !!body.upgrades);
    $("upgradeGrid").innerHTML = Object.entries(UPGRADES)
      .map(([type, u]) => {
        const level = g.upgrades[type],
          cost = g.upgradePrice(type),
          available = g.upgradeAvailable(type),
          maxed = cost === null,
          refund = level ? Math.floor(u.costs[level - 1] * 0.6) : 0;
        const current = u.values[level],
          next = maxed ? null : u.values[level + 1];
        return `<article class="upgrade-card ${available ? "" : "unavailable"}"><div class="upgrade-top"><span>${u.icon}</span><b>MK ${level + 1}${level === u.costs.length ? " · MAX" : ""}</b></div><h4>${u.name}</h4><p>${u.description}</p><div class="upgrade-value">${current}${next !== null ? " → " + next : ""} ${u.unit}</div><div class="upgrade-actions"><button class="secondary-button" data-buy="${type}" ${maxed || !available || g.money < cost ? "disabled" : ""}>${!available ? "NO STOCK" : maxed ? "MAXIMUM" : `BUY · ${cost} CR`}</button>${level ? `<button class="secondary-button sell-button" data-sell="${type}">SELL ${refund}</button>` : ""}</div></article>`;
      })
      .join("");
  }

  /** Keyboard-only menu navigation using the baseline arrow and engine keys. */
  handleMenuKey(event) {
    const g = this.game;
    if (!g.modal || g.modal === "title" || g.modal === "gameover") return false;
    if (g.modal === "map") {
      if (["ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        const count =
          this.mapTab === "contracts"
            ? g.contracts.length
            : g.universe.bodies.size;
        let i =
          this.mapTab === "contracts"
            ? this.mapSelection.index
            : [...g.universe.bodies.keys()].indexOf(this.mapSelection.id);
        i =
          ((Number.isFinite(i) ? i : 0) +
            (event.key === "ArrowDown" ? 1 : -1) +
            count) %
          count;
        this.mapSelection =
          this.mapTab === "contracts"
            ? { kind: "mission", index: i }
            : { kind: "place", id: [...g.universe.bodies.keys()][i] };
        this.renderMapList();
        return true;
      }
      if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        this.mapTab = this.mapTab === "contracts" ? "places" : "contracts";
        this.mapSelection =
          this.mapTab === "contracts"
            ? { kind: "mission", index: g.missionIndex }
            : { kind: "place", id: g.targetId };
        this.syncMapButtons();
        return true;
      }
      if (event.code === "Space") {
        event.preventDefault();
        this.commitCourse();
        return true;
      }
      return false;
    }
    const panel = $(g.modal === "station" ? "stationPanel" : "pausePanel");
    if (
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
    ) {
      event.preventDefault();
      const buttons = [
          ...panel.querySelectorAll("button:not(:disabled)"),
        ].filter((b) => b.offsetParent !== null),
        current = buttons.indexOf(document.activeElement),
        dir = ["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : -1,
        next = buttons[(current + dir + buttons.length) % buttons.length];
      next?.focus();
      return true;
    }
    if (event.code === "Space") {
      event.preventDefault();
      const active = document.activeElement;
      if (panel.contains(active) && active.tagName === "BUTTON") active.click();
      else panel.querySelector("button:not(:disabled)")?.click();
      return true;
    }
    return false;
  }
}
