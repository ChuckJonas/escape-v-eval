// Escape‑V — 2D space roguelike with arcade‑feeling gravity
// Single-file JS game engine (render, physics, guidance, UI)

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sign = (v) => (v < 0 ? -1 : v > 0 ? 1 : 0);

class RNG {
  constructor(seed = 123456789) { this.s = seed >>> 0; }
  next() { // xorshift32
    let x = this.s; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.s = x >>> 0; return this.s / 0xffffffff; }
  range(a, b) { return a + (b - a) * this.next(); }
  pick(arr) { return arr[(this.next() * arr.length) | 0]; }
}

class Vec2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  clone(){return new Vec2(this.x,this.y)}
  add(v){this.x+=v.x;this.y+=v.y;return this}
  sub(v){this.x-=v.x;this.y-=v.y;return this}
  mul(s){this.x*=s;this.y*=s;return this}
  imul(s){return this.mul(s)}
  len(){return Math.hypot(this.x,this.y)}
  set(x,y){this.x=x;this.y=y;return this}
  norm(){const l=this.len()||1;this.x/=l;this.y/=l;return this}
  static add(a,b){return new Vec2(a.x+b.x,a.y+b.y)}
  static sub(a,b){return new Vec2(a.x-b.x,a.y-b.y)}
  static mul(a,s){return new Vec2(a.x*s,a.y*s)}
  static dot(a,b){return a.x*b.x+a.y*b.y}
}

// Canvas + device setup
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let DPR = window.devicePixelRatio || 1;
function resize(){
  const w = window.innerWidth, h = window.innerHeight; canvas.width = Math.round(w*DPR); canvas.height = Math.round(h*DPR); canvas.style.width=w+'px'; canvas.style.height=h+'px'; ctx.setTransform(DPR,0,0,DPR,0,0);
}
window.addEventListener('resize', resize); resize();

// Game constants (tuned for arcade feel, scaled units)
const G = 6.674e-3; // tuned gravitational constant for gameplay
const ENGINE_MAX_THRUST = 0.22; // per unit mass accel at full power
const ENGINE_RAMP = 1.7; // power per second
const RCS_TORQUE = 6.0; // rad/s^2 nominal, upgraded later
const RCS_DAMP = 3.6; // stabilizer damping
const FUEL_BURN = 0.06; // fuel per second at full thrust
const LAND_SAFE_V = 2.6; // m/s safe landing vertical (base)
const LAND_RISK_V = 6.5; // m/s risky threshold (base)
const MAX_PREDICT_TIME = 120; // seconds horizon
const PREDICT_DT = 0.2; // seconds step in prediction
const CAMERA_SMOOTH = 0.12;
const ZOOM_MIN = 0.03, ZOOM_MAX = 3.0;

// State containers
const state = {
  time: 0,
  paused: false,
  warpHeld: false,
  warp: 1,
  rng: new RNG((Date.now()|0) ^ 0xC0DEX),
  input: {left:false,right:false,pro:false,retro:false,engine:false,stab:true,zoomIn:false,zoomOut:false,viewSystem:false},
  ui: {message:"", messageTTL:0, sound:true},
  camera: {pos:new Vec2(), zoom:0.25, targetZoom:0.25},
  ship: null,
  universe: null,
  missions: [],
  targets: [],
  currentTarget: 0,
  money: 0,
  score: 0,
  totalEarned: 0,
  bestScore: parseFloat(localStorage.getItem('escapeV_bestScore')||'0')||0,
};

// Bodies and orbital system
class Body {
  constructor({name, mass, radius, color, parent=null, orbitA=0, orbitW=0, phase=0, station=false}){
    this.name=name; this.mass=mass; this.radius=radius; this.color=color; this.parent=parent; this.orbitA=orbitA; this.orbitW=orbitW; this.phase=phase; this.station=station; this.children=[];
    if(parent){ parent.children.push(this); }
  }
  positionAt(t){
    if(!this.parent) return new Vec2(0,0);
    const ang = this.phase + t * this.orbitW; // circular orbit
    const p = new Vec2(Math.cos(ang)*this.orbitA, Math.sin(ang)*this.orbitA);
    return Vec2.add(this.parent.positionAt(t), p);
  }
  velocityAt(t){
    if(!this.parent) return new Vec2(0,0);
    const ang = this.phase + t * this.orbitW;
    const tangent = new Vec2(-Math.sin(ang), Math.cos(ang)).mul(this.orbitA * this.orbitW);
    return Vec2.add(this.parent.velocityAt(t), tangent);
  }
}

class Universe {
  constructor(){ this.bodies=[]; this.star=null; this.systemRadius=0; }
  static generate(seedRng){
    const u = new Universe();
    const star = new Body({name:'Helios', mass: 8e6, radius: 180, color:'#ffd27a'}); u.star = star; u.bodies.push(star);
    const planetCount = 4;
    let dist = 1200;
    for(let i=0;i<planetCount;i++){
      const mass = seedRng.range(2e4, 1.2e5);
      const radius = seedRng.range(80, 150);
      const a = dist; dist += seedRng.range(900, 1400);
      const w = Math.sqrt((G*(star.mass+mass)) / (a*a*a)); // circular
      const col = `hsl(${(i*60+ seedRng.range(-15,15))|0} 70% 60%)`;
      const phase = seedRng.range(0, TAU);
      const p = new Body({name:`P${i+1}`, mass, radius, color:col, parent: star, orbitA:a, orbitW:w, phase});
      u.bodies.push(p);
      // Moons
      const moonC = (seedRng.next()<0.8)?((seedRng.range(0,2)|0)+1):0;
      let md = 240;
      for(let m=0;m<moonC;m++){
        const mmass = seedRng.range(2e3,1.5e4);
        const mr = seedRng.range(30,70);
        const ma = md; md += seedRng.range(160,320);
        const mw = Math.sqrt((G*(p.mass+mmass)) / (ma*ma*ma));
        const mphase = seedRng.range(0, TAU);
        const mc = `hsl(${(i*60+ seedRng.range(-15,15))|0} 50% 75%)`;
        const moon = new Body({name:`P${i+1}‑M${m+1}`, mass:mmass, radius:mr, color:mc, parent:p, orbitA:ma, orbitW:mw, phase:mphase});
        u.bodies.push(moon);
      }
      // Occasionally a station on a planet
      if(seedRng.next()<0.7){ p.station = true; }
    }
    u.systemRadius = dist + 600;
    return u;
  }
}

function nextSystem(){
  // Generate a fresh system keeping player velocity and position relative to entry
  const old = state.universe; const s = state.ship; const entryVel = s.vel.clone();
  state.universe = Universe.generate(state.rng);
  const star = state.universe.star; const edgeDir = new Vec2(1,0); // spawn near inner edge
  const spawn = Vec2.mul(edgeDir, state.universe.systemRadius * 0.9);
  s.pos = spawn; s.vel = entryVel; s.landedOn = null; toast('New star system');
  // New missions scale up
  state.missions = createInitialMissions(state.universe.bodies.find(b=>b.parent===star) || star);
  for(const m of state.missions){ m.reward = Math.round(m.reward * 1.35); }
  state.targets = buildTargetsList(); state.currentTarget = 0;
}

class Ship {
  constructor(){
    this.pos = new Vec2(); this.vel = new Vec2();
    this.angle = -Math.PI/2; this.angVel = 0;
    this.mass = 100; // dry mass for feel
    this.fuel = 100; this.fuelMax = 100;
    this.hull = 100; this.hullMax = 100;
    this.enginePower = ENGINE_MAX_THRUST;
    this.rcsTorque = RCS_TORQUE;
    this.engine = 0; // throttle 0..1
    this.throttleTarget = 0;
    this.landedOn = null; // body when landed
    this.alive = true;
    this.upgrades = {tank1:false, thruster1:false, rcs1:false, gear1:false};
  }
}

function resetGame(){
  state.universe = Universe.generate(state.rng);
  state.ship = new Ship();
  // Place ship at surface of first planet with station or first body with surface
  const t = state.time;
  const planet = state.universe.bodies.find(b=>b.parent===state.universe.star) || state.universe.bodies[1];
  const pPos = planet.positionAt(t), pVel = planet.velocityAt(t);
  const phi = state.rng.range(0, TAU);
  const surface = new Vec2(Math.cos(phi), Math.sin(phi)).mul(planet.radius+4);
  state.ship.pos = Vec2.add(pPos, surface);
  // Give initial velocity equal to planet surface tangential velocity
  state.ship.vel = pVel.clone();
  state.ship.angle = Math.atan2(surface.y, surface.x) - Math.PI/2; // upright relative to surface
  state.ship.landedOn = planet;
  state.money = 100; state.score = 0;
  state.missions = createInitialMissions(planet);
  state.targets = buildTargetsList();
  state.currentTarget = 0;
  toast('Engines nominal. Press Space to lift off.');
}

function createInitialMissions(home){
  const ms = [];
  // Mission 1: Visit home station or nearest with station
  const stationBody = state.universe.bodies.find(b=>b.station) || home;
  ms.push({id:'m1', name:'Check In at Station', targetRef:stationBody.name, type:'reach', reward:80, done:false});
  // Mission 2: Touch down on a moon
  const moon = state.universe.bodies.find(b=>b.parent && b.parent!==state.universe.star);
  if(moon) ms.push({id:'m2', name:`Survey ${moon.name}`, targetRef:moon.name, type:'land', reward:140, done:false});
  // Mission 3: Outer relay (far planet)
  const far = [...state.universe.bodies].reverse().find(b=>b.parent===state.universe.star);
  if(far) ms.push({id:'m3', name:`Reach ${far.name}`, targetRef:far.name, type:'approach', reward:220, done:false});
  return ms;
}

function buildTargetsList(){
  // Missions first, then all bodies
  const targets = [];
  for(const m of state.missions){ if(!m.done) targets.push({kind:'mission', name:m.name, ref:m.targetRef, missionId:m.id}); }
  for(const b of state.universe.bodies){ if(b!==state.universe.star) targets.push({kind:'body', name:b.name, ref:b.name, offer:(b.station?'Station':'')}); }
  return targets;
}

function toast(msg, ttl=3){ state.ui.message = msg; state.ui.messageTTL = ttl; }

// Physics integration
function gravityAccel(pos, t){
  let ax=0, ay=0;
  for(const b of state.universe.bodies){ if(b===state.universe.star || b.mass>0){
      const bp = b.positionAt(t);
      const dx = bp.x - pos.x, dy = bp.y - pos.y;
      const r2 = dx*dx + dy*dy; const r = Math.sqrt(r2) + 1e-6;
      const a = G * b.mass / (r2+25); // soften
      ax += a * dx / r; ay += a * dy / r;
  }}
  return new Vec2(ax, ay);
}

function physicsStep(dt){
  const s = state.ship; if(!s.alive) return;
  const t = state.time;
  // dynamic landing thresholds with gear upgrade
  const landSafe = LAND_SAFE_V * (s.upgrades.gear1?1.4:1.0);
  const landRisk = LAND_RISK_V * (s.upgrades.gear1?1.2:1.0);
  if(s.landedOn){
    // Stay attached to body until thrust applied upward
    const body = s.landedOn; const bp = body.positionAt(t); const bv = body.velocityAt(t);
    const rel = Vec2.sub(s.pos, bp); const dist = rel.len();
    const rad = body.radius + 3.5; // small offset
    const n = rel.clone().norm();
    const tangent = new Vec2(-n.y, n.x);
    // Follow surface motion
    s.pos = Vec2.add(bp, n.mul(rad)); s.vel = bv.clone();
    // If engine thrust is applied, take off safely regardless of orientation
    const thrustAcc = s.engine * s.enginePower; // per sec^2
    const up = n.clone();
    if(state.input.engine && thrustAcc > 0.05){
      s.landedOn = null; // lift off
      // Nudge position outward to avoid immediate re‑contact and give initial upward impulse
      s.pos = Vec2.add(bp, up.clone().mul(rad + 1));
      s.vel = Vec2.add(s.vel, up.mul(0.6));
      toast('Lift off');
    }
  } else {
    // Rotation dynamics
    let torque = 0;
    if(state.input.left) torque -= s.rcsTorque;
    if(state.input.right) torque += s.rcsTorque;
    // Prograde/retrograde assist
    if(state.input.pro || state.input.retro){
      const v = s.vel.clone();
      const desired = Math.atan2(v.y, v.x) + (state.input.retro?Math.PI:0);
      let diff = ((desired - s.angle + Math.PI) % TAU + TAU) - Math.PI;
      const dir = Math.sign(diff);
      torque += dir * s.rcsTorque * 0.9;
      // Considered aligned -> damp
      if(Math.abs(diff) < 0.02) s.angVel *= 0.9;
    } else if(state.input.stab){
      // stabilizer gently stops rotation when no turn keys held
      if(!state.input.left && !state.input.right){
        torque += -s.angVel * RCS_DAMP;
      }
    }
    s.angVel += torque * dt; s.angVel = clamp(s.angVel, -6, 6);
    s.angle += s.angVel * dt;

    // Engine throttle ramp
    const target = state.input.engine ? 1 : 0;
    s.engine = lerp(s.engine, target, clamp(ENGINE_RAMP*dt, 0, 1));
    // Fuel burn
    if(s.engine>0 && s.fuel>0){
      const used = FUEL_BURN * s.engine * dt;
      s.fuel = Math.max(0, s.fuel - used);
      if(s.fuel<=0){ s.engine = 0; toast('Fuel depleted'); }
    } else s.engine = Math.min(s.engine, s.fuel>0?1:0);

    // Thrust
    if(s.engine>0){
      const thrust = s.enginePower * s.engine; // accel magnitude
      s.vel.x += Math.cos(s.angle) * thrust * dt;
      s.vel.y += Math.sin(s.angle) * thrust * dt;
    }

    // Gravity
    const a = gravityAccel(s.pos, t);
    s.vel.add(a.mul(dt));
    s.pos.add(Vec2.mul(s.vel, dt));

    // Check terrain contact
    for(const b of state.universe.bodies){
      const bp = b.positionAt(t);
      const rel = Vec2.sub(s.pos, bp);
      const dist = rel.len();
      if(dist < b.radius){
        // Impact
        const n = rel.clone().norm();
        const vrel = Vec2.sub(s.vel, b.velocityAt(t));
        const vn = vrel.x*n.x + vrel.y*n.y; // normal approach speed
        const speed = Math.abs(vn);
        if(speed < landSafe && Math.abs(((Math.atan2(n.y, n.x)-Math.PI/2)-s.angle+Math.PI)%TAU - Math.PI) < 0.6){
          // safe landing
          s.landedOn = b; s.angVel=0; s.vel = b.velocityAt(t); s.pos = Vec2.add(bp, n.mul(b.radius+3.5)); toast(`Landed on ${b.name}`);
        } else {
          // damage
          const dmg = clamp((speed - landSafe) * 8, 10, 90);
          s.hull -= dmg;
          if(s.hull <= 0){ s.alive=false; endRun('Hull destroyed'); }
          else { toast(`Hard impact −${dmg|0}% hull`); }
          // bounce slightly
          s.pos = Vec2.add(bp, n.mul(b.radius + 2));
          s.vel = Vec2.add(b.velocityAt(t), vrel.mul(-0.4));
        }
        break;
      }
    }
  }
}

function endRun(reason){
  state.score = Math.max(state.score, state.money);
  if(state.score > state.bestScore){ state.bestScore = state.score; localStorage.setItem('escapeV_bestScore', String(state.bestScore)); }
  showRunEnd(reason);
}

// Prediction (primary guidance)
function predictPath(){
  const s = state.ship; const pts=[]; const t0 = state.time; let impact=null;
  let pos = s.pos.clone(); let vel = s.vel.clone();
  let t = 0; const maxT = MAX_PREDICT_TIME;
  while(t < maxT && pts.length < 1600){
    // RK2 midpoint for stability
    const a1 = gravityAccel(pos, t0 + t);
    const midPos = Vec2.add(pos, Vec2.mul(vel, PREDICT_DT*0.5));
    const midVel = Vec2.add(vel, Vec2.mul(a1, PREDICT_DT*0.5));
    const a2 = gravityAccel(midPos, t0 + t + PREDICT_DT*0.5);
    vel.add(Vec2.mul(a2, PREDICT_DT));
    pos.add(Vec2.mul(midVel, PREDICT_DT));
    t += PREDICT_DT;
    // impact check
    for(const b of state.universe.bodies){
      const bp = b.positionAt(t0 + t);
      const rel = Vec2.sub(pos, bp);
      if(rel.len() < b.radius){
        // compute impact speed
        const vrel = Vec2.sub(vel, b.velocityAt(t0+t));
        impact = {body:b, t, speed:vrel.len(), point: bp.clone().add(rel)}; t = maxT; break;
      }
    }
    if((pts.length%2)===0) pts.push({x:pos.x,y:pos.y,t});
  }
  return {pts, impact};
}

// Rendering helpers
function worldToScreen(v){ const c = state.camera; return {x:(v.x - c.pos.x)*c.zoom + canvas.width/DPR/2, y:(v.y - c.pos.y)*c.zoom + canvas.height/DPR/2}; }
function drawCircle(x,y,r,color,fill=true){ ctx.beginPath(); ctx.arc(x,y,r,0,TAU); if(fill){ctx.fillStyle=color;ctx.fill();} else {ctx.strokeStyle=color;ctx.stroke();}}

function renderBodies(){
  const t = state.time;
  for(const b of state.universe.bodies){
    const p = b.positionAt(t); const s = worldToScreen(p);
    const rr = Math.max(1.5, b.radius * state.camera.zoom);
    ctx.fillStyle = b===state.universe.star? '#ffd27a' : b.color;
    drawCircle(s.x, s.y, rr, ctx.fillStyle);
    // Mass indicator: small ring thickness scales with mass
    if(b!==state.universe.star){
      ctx.strokeStyle = '#ffffff22'; ctx.lineWidth = Math.min(4, Math.max(1, Math.log10(b.mass)*0.7));
      ctx.beginPath(); ctx.arc(s.x, s.y, rr+ctx.lineWidth*1.5, 0, TAU); ctx.stroke();
    }
    // Name
    if(rr>2){ ctx.fillStyle = '#9cb6d3'; ctx.font = '12px IBM Plex Sans'; ctx.fillText(`${b.name}`, s.x+rr+4, s.y-rr-4); }
  }
}

function renderShip(){
  const s = state.ship; const p = worldToScreen(s.pos);
  // ship body
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(s.angle);
  const scale = Math.max(0.8, Math.min(1.6, 20*state.camera.zoom));
  ctx.scale(scale, scale);
  // fuselage
  ctx.fillStyle = '#cfe7ff'; ctx.strokeStyle = '#b0d0f0'; ctx.lineWidth=0.8;
  ctx.beginPath(); ctx.moveTo(9,0); ctx.lineTo(-6,-5); ctx.lineTo(-10,0); ctx.lineTo(-6,5); ctx.closePath(); ctx.fill(); ctx.stroke();
  // RCS puffs
  if(state.input.left || state.input.right || (!state.input.left && !state.input.right && state.input.stab && Math.abs(s.angVel)>0.2)){
    ctx.fillStyle = '#8cd3ff';
    if(state.input.left || s.angVel< -0.2){ ctx.fillRect(-6,5, -3,1.2); }
    if(state.input.right || s.angVel> 0.2){ ctx.fillRect(-6,-6, -3,1.2); }
  }
  // main engine flame
  if(s.engine>0){
    ctx.fillStyle = '#62e0ff'; ctx.beginPath(); ctx.moveTo(-10,0); ctx.lineTo(-18 - s.engine*6, -3); ctx.lineTo(-18 - s.engine*6, 3); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function renderPrediction(pred){
  if(!pred || pred.pts.length<2) return;
  ctx.strokeStyle = '#62e0ff55'; ctx.lineWidth = 2; ctx.beginPath();
  for(let i=0;i<pred.pts.length;i++){
    const s = worldToScreen(pred.pts[i]); if(i===0) ctx.moveTo(s.x,s.y); else ctx.lineTo(s.x,s.y);
  }
  ctx.stroke();
  // time marks every 10s
  ctx.fillStyle = '#62e0ff88'; ctx.font='11px IBM Plex Sans';
  for(const pt of pred.pts){ if(Math.abs(pt.t/10 - Math.round(pt.t/10)) < 0.01){ const s = worldToScreen(pt); ctx.fillRect(s.x-2,s.y-2,4,4); }}
  if(pred.impact){
    const s = worldToScreen(pred.impact.point);
    const landSafe = LAND_SAFE_V * (state.ship.upgrades.gear1?1.4:1.0);
    const landRisk = LAND_RISK_V * (state.ship.upgrades.gear1?1.2:1.0);
    ctx.strokeStyle = pred.impact.speed<landSafe? '#7dffb0' : pred.impact.speed<landRisk? '#ffcc66' : '#ff6b6b';
    ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(s.x,s.y, 12, 0, TAU); ctx.stroke();
  }
}

function renderTargetMarkers(){
  const target = state.targets[state.currentTarget]; if(!target) return;
  const body = state.universe.bodies.find(b=>b.name===target.ref);
  if(!body) return;
  const bp = body.positionAt(state.time); const bs = worldToScreen(bp);
  const w = canvas.width/DPR, h=canvas.height/DPR;
  const margin = 24; const on = bs.x>=margin && bs.x<=w-margin && bs.y>=margin && bs.y<=h-margin;
  const name = `${target.name}`;
  ctx.fillStyle='#62e0ff'; ctx.font='12px IBM Plex Sans';
  if(on){ ctx.fillText(name, bs.x+10, bs.y-10); drawCircle(bs.x,bs.y,6,'#62e0ff',false); }
  else {
    // edge indicator
    const cx = clamp(bs.x, margin, w-margin), cy = clamp(bs.y, margin, h-margin);
    drawCircle(cx,cy,7,'#62e0ff',false);
    // arrow
    const ang = Math.atan2(bs.y-h/2, bs.x-w/2);
    ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.fillStyle='#62e0ff'; ctx.beginPath(); ctx.moveTo(10,0); ctx.lineTo(-4,-5); ctx.lineTo(-4,5); ctx.closePath(); ctx.fill(); ctx.restore();
  }
}

function nearestBodyInfo(){
  const s = state.ship, t = state.time; let bestAlt=null, nearest=null; let bestInfluence=null, dominant=null;
  for(const b of state.universe.bodies){
    const bp = b.positionAt(t); const dvec = Vec2.sub(s.pos, bp); const d = dvec.len();
    const alt = d - b.radius; if(bestAlt===null || alt<bestAlt){ bestAlt=alt; nearest=b; }
    const infl = G * b.mass / Math.max(25, d*d); if(bestInfluence===null || infl>bestInfluence){ bestInfluence=infl; dominant=b; }
  }
  // Use dominant for secondary guidance; altitude relative to nearest
  return {body:dominant||nearest, alt:(bestAlt||0)};
}

function updateCamera(pred){
  const ship = state.ship; const target = state.targets[state.currentTarget];
  let focus = ship.pos.clone();
  if(target){ const body = state.universe.bodies.find(b=>b.name===target.ref); if(body){ focus = Vec2.mul(Vec2.add(ship.pos, body.positionAt(state.time)), 0.5); }}
  if(state.input.viewSystem){
    focus = state.universe.star.positionAt(state.time);
    state.camera.targetZoom = clamp((Math.min(canvas.width/DPR, canvas.height/DPR) * 0.8) / (state.universe.systemRadius*2), ZOOM_MIN*0.25, ZOOM_MAX);
  } else {
    // Auto zoom: include ship and target
    let desired = 0.25;
    if(target){ const body = state.universe.bodies.find(b=>b.name===target.ref); if(body){ const bp = body.positionAt(state.time); const d = Vec2.sub(ship.pos, bp).len(); const k = Math.max(180, d*1.2); desired = clamp(Math.min(canvas.width/DPR, canvas.height/DPR)/k, ZOOM_MIN, ZOOM_MAX); }}
    // zoom tweaked when landing
    if(ship.landedOn) desired = Math.min(ZOOM_MAX*0.6, Math.max(desired, 0.9));
    // zoom in when imminent impact
    if(pred && pred.impact && pred.impact.t < 6) desired = Math.max(desired, 0.8);
    state.camera.targetZoom = desired;
  }
  // Player zoom overrides
  if(state.input.zoomIn) state.camera.targetZoom *= 1.01;
  if(state.input.zoomOut) state.camera.targetZoom *= 0.99;
  state.camera.targetZoom = clamp(state.camera.targetZoom, ZOOM_MIN, ZOOM_MAX);
  state.camera.zoom = lerp(state.camera.zoom, state.camera.targetZoom, CAMERA_SMOOTH);
  state.camera.pos.x = lerp(state.camera.pos.x, focus.x, CAMERA_SMOOTH);
  state.camera.pos.y = lerp(state.camera.pos.y, focus.y, CAMERA_SMOOTH);
}

function renderHUD(pred){
  const tl = document.getElementById('top-left');
  const tc = document.getElementById('top-center');
  const bottom = document.getElementById('bottom');
  const s = state.ship; const {body, alt} = nearestBodyInfo();
  const spd = s.vel.len();
  const tgt = state.targets[state.currentTarget];
  let targetTxt = '';
  if(tgt){ const b = state.universe.bodies.find(x=>x.name===tgt.ref); if(b){ const to = Vec2.sub(b.positionAt(state.time), s.pos); const d = to.len(); const dir = to.clone().norm(); const vrel = Vec2.sub(s.vel, b.velocityAt(state.time)); const approach = -Vec2.dot(vrel, dir); targetTxt = `${tgt.name} — ${(d|0)}m — ${(approach>=0?'-':'+')}${Math.abs(approach)|0} m/s`; }}
  tc.textContent = targetTxt;
  // Top left info
  const stab = state.input.stab?'ON':'OFF';
  tl.textContent = `v ${spd.toFixed(1)} m/s\nalt ${Math.max(0, alt|0)} m — near ${body?.name||''}\nengine ${(s.engine*100)|0}% — warp x${state.warp} — zoom ${(state.camera.zoom).toFixed(2)}\nstab ${stab}`;
  // Bottom bars
  bottom.innerHTML = '';
  const addBar = (label, frac, cls='')=>{
    const div = document.createElement('div'); div.style.minWidth='180px';
    const lab = document.createElement('div'); lab.className='legend'; lab.textContent=label; div.appendChild(lab);
    const bar = document.createElement('div'); bar.className='bar '+cls; const span = document.createElement('span'); span.style.width=(frac*100)+'%'; bar.appendChild(span); div.appendChild(bar);
    bottom.appendChild(div);
  };
  addBar('Fuel', state.ship.fuel/state.ship.fuelMax, state.ship.fuel<10?'warn':'');
  addBar('Hull', state.ship.hull/state.ship.hullMax, state.ship.hull<40?(state.ship.hull<15?'bad':'warn'):'');
  addBar('Power', state.ship.engine);
  const stats = document.createElement('div'); stats.innerHTML = `<span class="legend">$</span> <span class="value">${state.money|0}</span> &nbsp; <span class="legend">Score</span> <span class="value">${state.score|0}</span> &nbsp; <span class="legend">Best</span> <span class="value">${state.bestScore|0}</span>`; bottom.appendChild(stats);
  const msg = document.getElementById('messages');
  msg.textContent = state.ui.message; if(state.ui.messageTTL>0){ state.ui.messageTTL -= dtRender; if(state.ui.messageTTL<=0) msg.textContent=''; }

  // Secondary guidance: velocity vector and surface normal near body
  if(body){
    const bp = body.positionAt(state.time); const bs = worldToScreen(bp); const sp = worldToScreen(state.ship.pos);
    // velocity vector relative to body
    const vrel = Vec2.sub(state.ship.vel, body.velocityAt(state.time));
    const vEnd = {x: sp.x + vrel.x*state.camera.zoom*0.4, y: sp.y + vrel.y*state.camera.zoom*0.4};
    ctx.strokeStyle='#7dffb0aa'; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(sp.x, sp.y); ctx.lineTo(vEnd.x, vEnd.y); ctx.stroke();
    // altitude line
    ctx.strokeStyle='#9cb6d388'; ctx.beginPath(); ctx.moveTo(sp.x, sp.y); ctx.lineTo(bs.x, bs.y); ctx.stroke();
  }

  // Impact info
  if(pred && pred.impact){
    const eta = pred.impact.t; const sp = pred.impact.speed;
    if(eta < 25){
      const txt = `Impact in ${eta.toFixed(1)}s @ ${sp.toFixed(1)} m/s`;
      msg.textContent = txt;
      if(eta<10){ msg.classList.add('bad-text'); } else { msg.classList.remove('bad-text'); }
    }
  }
}

function renderCloseInset(){
  if(state.camera.zoom > 0.18) return;
  const w = canvas.width/DPR, h = canvas.height/DPR; const size = 140; const pad = 10; const x = w - size - pad, y = pad;
  // panel
  ctx.fillStyle = '#0b1220cc'; ctx.strokeStyle='#1e2a3c'; ctx.lineWidth=2; ctx.fillRect(x,y,size,size); ctx.strokeRect(x+0.5,y+0.5,size-1,size-1);
  // local transform center
  ctx.save(); ctx.beginPath(); ctx.rect(x,y,size,size); ctx.clip();
  const s = state.ship; const center = {x:x+size/2, y:y+size/2};
  // draw nearby surface indicator if dominant body exists
  const {body} = nearestBodyInfo(); if(body){
    const bp = body.positionAt(state.time); const rel = Vec2.sub(s.pos, bp); const n = rel.clone().norm();
    const surf = {x:center.x + n.x*50, y:center.y + n.y*50};
    ctx.strokeStyle='#385277'; ctx.beginPath(); ctx.moveTo(center.x, center.y); ctx.lineTo(surf.x, surf.y); ctx.stroke();
  }
  // ship
  ctx.translate(center.x, center.y); ctx.rotate(s.angle);
  ctx.scale(3,3);
  ctx.fillStyle = '#cfe7ff'; ctx.strokeStyle = '#b0d0f0'; ctx.lineWidth=0.8;
  ctx.beginPath(); ctx.moveTo(9,0); ctx.lineTo(-6,-5); ctx.lineTo(-10,0); ctx.lineTo(-6,5); ctx.closePath(); ctx.fill(); ctx.stroke();
  if(state.ship.engine>0){ ctx.fillStyle='#62e0ff'; ctx.beginPath(); ctx.moveTo(-10,0); ctx.lineTo(-18 - state.ship.engine*6, -3); ctx.lineTo(-18 - state.ship.engine*6, 3); ctx.closePath(); ctx.fill(); }
  ctx.restore();
}

// Menus and interactions
const pauseMenu = document.getElementById('pauseMenu');
const mapMenu = document.getElementById('mapMenu');
const stationMenu = document.getElementById('stationMenu');
const runEndMenu = document.getElementById('runEnd');

function showPause(){
  pauseMenu.classList.remove('hidden');
  pauseMenu.innerHTML = `<div class="card">
    <h2>Paused</h2>
    <p>Esc to resume. Arrow keys to steer, Space to thrust. S toggles stabilizer.</p>
    <label><input type="checkbox" id="soundToggle" ${state.ui.sound?'checked':''}/> Sound</label>
    <div style="margin-top:12px; display:flex; gap:8px; flex-wrap:wrap;">
      <button id="btn-resume">Resume (Esc)</button>
      <button id="btn-reset">Restart Run</button>
    </div>
  </div>`;
  document.getElementById('btn-resume').onclick = ()=>{ hidePause(); };
  document.getElementById('btn-reset').onclick = ()=>{ hidePause(); resetGame(); };
  document.getElementById('soundToggle').onchange = (e)=>{ state.ui.sound = e.target.checked; };
}
function hidePause(){ pauseMenu.classList.add('hidden'); }

function showMap(){
  mapMenu.classList.remove('hidden');
  const items = state.targets.map((t,i)=>{
    const b = state.universe.bodies.find(x=>x.name===t.ref); const d = b? (Vec2.sub(b.positionAt(state.time), state.ship.pos).len()|0) : 0;
    const offer = t.kind==='mission'? 'Mission' : (t.offer||'');
    return `<li data-i="${i}"><strong>${t.name}</strong> <span class="legend">${t.ref}</span> — <span class="accent">${d}m</span> ${offer?`<span class="legend">— ${offer}</span>`:''}</li>`;
  }).join('');
  mapMenu.innerHTML = `<div class="card">
    <h2>Targets & Map</h2>
    <ol id="targetList" style="columns:2; gap:24px;">${items}</ol>
    <div class="legend">Click a target to set it. T to close.</div>
  </div>`;
  mapMenu.querySelectorAll('#targetList li').forEach(li=> li.onclick = ()=>{ state.currentTarget = parseInt(li.dataset.i); hideMap(); });
}
function hideMap(){ mapMenu.classList.add('hidden'); }

function showStation(body){
  stationMenu.classList.remove('hidden');
  const s = state.ship;
  const upgrades = [
    {key:'tank1', name:'Fuel Tank +50%', price:120, apply:()=>{ s.fuelMax*=1.5; s.fuel=s.fuelMax; }},
    {key:'thruster1', name:'Engine +30%', price:160, apply:()=>{ s.enginePower*=1.3; }},
    {key:'rcs1', name:'RCS +30%', price:110, apply:()=>{ s.rcsTorque*=1.3; }},
    {key:'gear1', name:'Landing Gear (safer landings)', price:140, apply:()=>{ /* effect via thresholds handled */ }},
  ];
  const owned = (k)=> s.upgrades[k];
  const canBuy = (p)=> state.money>=p;
  stationMenu.innerHTML = `<div class="card">
    <h2>${body.name} Station</h2>
    <div class="row" style="gap:16px; align-items:flex-end;">
      <div><div class="legend">Fuel</div><div class="bar"><span style="width:${(s.fuel/s.fuelMax*100)|0}%"></span></div></div>
      <button id="btn-refuel">Refuel ($20)</button>
      <div><div class="legend">Hull</div><div class="bar ${s.hull<40?(s.hull<15?'bad':'warn'):''}"><span style="width:${(s.hull/s.hullMax*100)|0}%"></span></div></div>
      <button id="btn-repair">Repair ($30)</button>
      <div class="legend">Money: $${state.money|0}</div>
    </div>
    <h3>Upgrades</h3>
    <ul id="upgList">
      ${upgrades.map(u=>{
        if(!owned(u.key)) return `<li><button data-k="${u.key}">Buy — ${u.name} — $${u.price}</button></li>`;
        const sell = Math.round(u.price*0.6);
        return `<li>${u.name} — Owned <button data-sell="${u.key}">Sell $${sell}</button></li>`;
      }).join('')}
    </ul>
    <div class="legend">Enter to close</div>
  </div>`;
  stationMenu.querySelector('#btn-refuel').onclick = ()=>{ if(state.money>=20){ state.money-=20; s.fuel=s.fuelMax; toast('Refueled'); renderHUD(); } };
  stationMenu.querySelector('#btn-repair').onclick = ()=>{ if(state.money>=30){ state.money-=30; s.hull=s.hullMax; toast('Repaired'); renderHUD(); } };
  stationMenu.querySelectorAll('#upgList button').forEach(btn=> btn.onclick = ()=>{
    if(btn.dataset.k){
      const u = upgrades.find(x=>x.key===btn.dataset.k); if(!u) return; if(owned(u.key)||!canBuy(u.price)) return; state.money-=u.price; s.upgrades[u.key]=true; u.apply(); toast('Upgrade purchased'); showStation(body);
    } else if(btn.dataset.sell){
      const u = upgrades.find(x=>x.key===btn.dataset.sell); if(!u || !owned(u.key)) return; const refund = Math.round(u.price*0.6); state.money+=refund; s.upgrades[u.key]=false; // revert approx effect for simple upgrades
      if(u.key==='tank1'){ s.fuelMax/=1.5; s.fuel=Math.min(s.fuel, s.fuelMax); }
      if(u.key==='thruster1'){ s.enginePower/=1.3; }
      if(u.key==='rcs1'){ s.rcsTorque/=1.3; }
      toast('Upgrade sold'); showStation(body);
    }
  });
}
function hideStation(){ stationMenu.classList.add('hidden'); }

function showRunEnd(reason){
  runEndMenu.classList.remove('hidden');
  runEndMenu.innerHTML = `<div class="card" style="text-align:center;">
    <h2>Run Over</h2>
    <p>${reason}</p>
    <div class="legend">Score: ${state.score|0} — Best: ${state.bestScore|0}</div>
    <div style="margin-top:12px"><button id="btn-newrun">Start New Run</button></div>
  </div>`;
  document.getElementById('btn-newrun').onclick = ()=>{ runEndMenu.classList.add('hidden'); resetGame(); };
}

// Missions progression
function checkMissions(){
  const t = state.time; const s = state.ship;
  for(const m of state.missions){ if(m.done) continue; const b = state.universe.bodies.find(x=>x.name===m.targetRef); if(!b) continue;
    const d = Vec2.sub(b.positionAt(t), s.pos).len() - b.radius;
    if(m.type==='reach' && d < 120){ completeMission(m); }
    else if(m.type==='approach' && d < 260){ completeMission(m); }
    else if(m.type==='land' && s.landedOn===b){ completeMission(m); }
  }
}
function completeMission(m){
  m.done=true; state.money += m.reward; state.totalEarned += m.reward; state.score = state.totalEarned; toast(`Mission complete: +$${m.reward}`);
  // If current target was this mission, retarget to next mission
  const wasMission = state.targets[state.currentTarget] && state.targets[state.currentTarget].missionId===m.id;
  state.targets = buildTargetsList();
  if(wasMission){
    const nextMissionIdx = state.targets.findIndex(t=>t.kind==='mission');
    if(nextMissionIdx>=0) state.currentTarget = nextMissionIdx; else state.currentTarget = 0;
  }
}

// Controls
const Keys = {Left:37,Up:38,Right:39,Down:40,Space:32,S:83,W:87,Minus:189,Equal:187,Tab:9,T:84,V:86,Enter:13,Esc:27};
const down = new Set();
document.addEventListener('keydown', (e)=>{
  down.add(e.keyCode);
  if(e.keyCode===Keys.Left) state.input.left=true;
  if(e.keyCode===Keys.Right) state.input.right=true;
  if(e.keyCode===Keys.Up) state.input.pro=true;
  if(e.keyCode===Keys.Down) state.input.retro=true;
  if(e.keyCode===Keys.Space) state.input.engine=true;
  if(e.keyCode===Keys.S) { state.input.stab = !state.input.stab; }
  if(e.keyCode===Keys.W) state.warpHeld = true;
  if(e.keyCode===Keys.Minus) state.input.zoomOut=true;
  if(e.keyCode===Keys.Equal) state.input.zoomIn=true;
  if(e.keyCode===Keys.Tab){
    e.preventDefault();
    // Cycle through mission targets only
    const missionIdxs = state.targets.map((t,i)=> t.kind==='mission'?i:-1).filter(i=>i>=0);
    if(missionIdxs.length){
      const cur = state.currentTarget; let k = missionIdxs.indexOf(cur); k = (k+1) % missionIdxs.length; state.currentTarget = missionIdxs[k];
    } else { state.currentTarget = (state.currentTarget+1) % state.targets.length; }
  }
  if(e.keyCode===Keys.T){ if(mapMenu.classList.contains('hidden')) showMap(); else hideMap(); }
  if(e.keyCode===Keys.V) state.input.viewSystem=true;
  if(e.keyCode===Keys.Enter){ if(state.ship.landedOn && state.ship.landedOn.station){ if(stationMenu.classList.contains('hidden')) showStation(state.ship.landedOn); else hideStation(); } }
  if(e.keyCode===Keys.Esc){ if(pauseMenu.classList.contains('hidden')) showPause(); else hidePause(); }
});
document.addEventListener('keyup', (e)=>{
  down.delete(e.keyCode);
  if(e.keyCode===Keys.Left) state.input.left=false;
  if(e.keyCode===Keys.Right) state.input.right=false;
  if(e.keyCode===Keys.Up) state.input.pro=false;
  if(e.keyCode===Keys.Down) state.input.retro=false;
  if(e.keyCode===Keys.Space) state.input.engine=false;
  if(e.keyCode===Keys.W) state.warpHeld=false;
  if(e.keyCode===Keys.Minus) state.input.zoomOut=false;
  if(e.keyCode===Keys.Equal) state.input.zoomIn=false;
  if(e.keyCode===Keys.V) state.input.viewSystem=false;
});
canvas.addEventListener('wheel', (e)=>{ state.camera.targetZoom *= e.deltaY<0?1.05:0.95; state.camera.targetZoom = clamp(state.camera.targetZoom, ZOOM_MIN, ZOOM_MAX); });

// Touch control mapping
const touch = {
  btn: (id, onDown, onUp)=>{ const el = document.getElementById(id); if(!el) return; const set=(v)=>{ el.classList.toggle('active', v); };
    const downEv=(e)=>{ e.preventDefault(); onDown(); set(true); };
    const upEv=(e)=>{ e.preventDefault(); onUp&&onUp(); set(false); };
    el.addEventListener('touchstart', downEv); el.addEventListener('mousedown', downEv);
    el.addEventListener('touchend', upEv); el.addEventListener('mouseup', upEv); el.addEventListener('mouseleave', ()=>set(false)); },
};
function setupTouch(){
  const wrap = document.getElementById('touch-controls');
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if(isMobile) wrap.classList.remove('hidden');
  touch.btn('btn-left', ()=> state.input.left=true, ()=> state.input.left=false);
  touch.btn('btn-right', ()=> state.input.right=true, ()=> state.input.right=false);
  touch.btn('btn-pro', ()=> state.input.pro=true, ()=> state.input.pro=false);
  touch.btn('btn-retro', ()=> state.input.retro=true, ()=> state.input.retro=false);
  touch.btn('btn-engine', ()=> state.input.engine=true, ()=> state.input.engine=false);
  touch.btn('btn-stab', ()=> state.input.stab=!state.input.stab);
  touch.btn('btn-warp', ()=> state.warpHeld=true, ()=> state.warpHeld=false);
  touch.btn('btn-v', ()=> state.input.viewSystem=true, ()=> state.input.viewSystem=false);
  touch.btn('btn-tab', ()=> { state.currentTarget=(state.currentTarget+1)%state.targets.length; });
  touch.btn('btn-map', ()=> { if(mapMenu.classList.contains('hidden')) showMap(); else hideMap(); });
  touch.btn('btn-enter', ()=> { if(state.ship.landedOn && state.ship.landedOn.station){ if(stationMenu.classList.contains('hidden')) showStation(state.ship.landedOn); else hideStation(); } });
}

// Main loop (fixed physics, variable render)
let acc = 0, last=performance.now();
let dtRender = 0;
function loop(now){
  dtRender = (now - last)/1000; last = now; if(dtRender>0.1) dtRender=0.1;
  const warp = state.warpHeld? 8 : 1; state.warp = warp;
  acc += dtRender * warp;
  const fixed = 1/120;
  while(acc >= fixed){ physicsStep(fixed); state.time += fixed; acc -= fixed; }

  // Compute prediction before camera to inform zoom decisions
  const pred = predictPath();
  updateCamera(pred);
  const w = canvas.width/DPR, h = canvas.height/DPR;
  ctx.clearRect(0,0,w,h);
  // background stars
  ctx.fillStyle='#0a0f19'; ctx.fillRect(0,0,w,h);
  ctx.fillStyle='#ffffff11'; for(let i=0;i<60;i++){ const x=(i*97%w), y=(i*71%h); ctx.fillRect(x,y,1,1); }

  renderBodies();
  renderPrediction(pred);
  renderShip();
  renderTargetMarkers();
  renderHUD(pred);
  renderCloseInset();
  checkMissions();

  // System progression: generate a new star system when far beyond system radius
  const distFromStar = Vec2.sub(state.ship.pos, state.universe.star.positionAt(state.time)).len();
  const threshold = state.universe.systemRadius * 1.25;
  if(distFromStar > threshold){
    nextSystem();
  }

  requestAnimationFrame(loop);
}

// UI buttons, start
setupTouch();
resetGame();
requestAnimationFrame(loop);
