// Vector math
export interface Vec2 {
  x: number;
  y: number;
}

// Celestial body types
export type BodyType = 'star' | 'planet' | 'moon' | 'asteroid' | 'station';

export interface CelestialBody {
  id: string;
  type: BodyType;
  name: string;
  position: Vec2;
  velocity: Vec2;
  radius: number;
  mass: number;
  color: string;
  hasAtmosphere: boolean;
  hasStation: boolean;

  // Orbital parameters
  orbitParent?: CelestialBody;
  orbitRadius?: number;
  orbitPeriod?: number;
  orbitPhase?: number;
  rotation?: number;

  // Landing state
  landed?: boolean;
  landingZones?: Vec2[];
}

// Player ship
export interface Ship {
  id: string;
  position: Vec2;
  velocity: Vec2;
  rotation: number;
  angularVelocity: number;

  fuel: number;
  fuelCapacity: number;
  hull: number;
  hullMax: number;
  enginePower: number;
  maxEngineThrust: number;

  // State
  landed: boolean;
  landedOn?: CelestialBody;
  fuel_burn_rate: number;
  rcs_torque: number;

  // Upgrades
  upgrades: {
    engineThrust: number;
    fuelCapacity: number;
    scannerRange: number;
    armor: number;
  };

  // Active mission
  activeMission?: Mission;
  score: number;
  level: number;
}

// Mission system
export interface Mission {
  id: string;
  type: 'cargo' | 'rescue' | 'exploration';
  origin: CelestialBody;
  destination: CelestialBody;
  reward: number;
  difficulty: number;
  completed: boolean;
}

// Star system
export interface StarSystem {
  id: string;
  x: number;
  y: number;
  seed: number;
  primaryStar: CelestialBody;
  bodies: CelestialBody[];
  missions: Mission[];
  discovered: boolean;
  lastVisit: number;
}

// Game state
export type GameScreen =
  | 'menu'
  | 'flying'
  | 'map'
  | 'landed'
  | 'station'
  | 'settings'
  | 'paused'
  | 'gameover';

export interface GameState {
  screen: GameScreen;
  ship: Ship;
  currentSystem: StarSystem;
  nearbySystems: StarSystem[];

  // UI state
  selectedTarget?: CelestialBody;
  targetDistance?: number;
  targetClosingSpeed?: number;
  guidanceMode: 'solar' | 'body';
  autopilot: boolean;
  stabilizer: boolean;
  timeWarp: boolean;

  // Game tracking
  totalScore: number;
  bestScore: number;
  missionLog: Mission[];
  visitedSystems: Set<string>;

  // Input
  input: InputState;
}

// Input state
export interface InputState {
  steer: number;
  accelerate: number;
  mainEngine: boolean;
  stabilizer: boolean;
  timeWarp: boolean;
  prograde: boolean;
  retrograde: boolean;
  actions: {
    scan: boolean;
    map: boolean;
    nextTarget: boolean;
    toggleGuidance: boolean;
    viewSystem: boolean;
    land: boolean;
    pause: boolean;
  };
}

// Physics
export interface PhysicsState {
  position: Vec2;
  velocity: Vec2;
  acceleration: Vec2;
  rotation: number;
  angularVelocity: number;
  angularAcceleration: number;
}

export interface TrajectoryPoint {
  position: Vec2;
  velocity: Vec2;
  time: number;
}

// Rendering
export interface Camera {
  x: number;
  y: number;
  zoom: number;
  targetZoom: number;
}

export interface RenderContext {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  camera: Camera;
  gameState: GameState;
}
