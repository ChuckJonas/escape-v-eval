import { generateStarSystem } from '../core/universe-gen.js';
import * as math from '../core/math.js';
const STARTING_FUEL = 1000;
const STARTING_HULL = 100;
export function createInitialState() {
    // Create starting ship in parking orbit around first planet
    const ship = {
        id: 'player',
        position: math.vec(0, 7e7),
        velocity: math.vec(80, 0),
        rotation: 0,
        angularVelocity: 0,
        fuel: STARTING_FUEL,
        fuelCapacity: STARTING_FUEL,
        hull: STARTING_HULL,
        hullMax: STARTING_HULL,
        enginePower: 0,
        maxEngineThrust: 500,
        landed: false,
        fuel_burn_rate: 50,
        rcs_torque: 2,
        upgrades: {
            engineThrust: 1,
            fuelCapacity: 1,
            scannerRange: 1,
            armor: 1,
        },
        score: 0,
        level: 1,
    };
    // Create starting system (Sector 0, 0)
    const startingSystem = generateStarSystem(0, 0, 0);
    // Place ship in parking orbit around first planet
    const firstPlanet = startingSystem.bodies.find(b => b.type === 'planet');
    if (firstPlanet) {
        ship.position = math.add(firstPlanet.position, math.vec(firstPlanet.radius * 3, 0));
        ship.velocity = math.vec(0, 100); // Orbital velocity
    }
    const gameState = {
        screen: 'flying',
        ship,
        currentSystem: startingSystem,
        nearbySystems: [],
        selectedTarget: firstPlanet || startingSystem.bodies[1], // First planet
        targetDistance: 0,
        targetClosingSpeed: 0,
        guidanceMode: 'solar',
        autopilot: false,
        stabilizer: true,
        timeWarp: false,
        totalScore: 0,
        bestScore: 0,
        missionLog: [],
        visitedSystems: new Set([startingSystem.id]),
        input: {
            steer: 0,
            accelerate: 0,
            mainEngine: false,
            stabilizer: true,
            timeWarp: false,
            prograde: false,
            retrograde: false,
            actions: {
                scan: false,
                map: false,
                nextTarget: false,
                toggleGuidance: false,
                viewSystem: false,
                land: false,
                pause: false,
            },
        },
    };
    return gameState;
}
export function transitionScreen(gameState, newScreen) {
    const validTransitions = {
        menu: ['flying'],
        flying: ['map', 'landed', 'paused', 'gameover'],
        map: ['flying'],
        landed: ['station'],
        station: ['flying'],
        settings: ['flying', 'menu', 'paused'],
        paused: ['flying', 'menu'],
        gameover: ['menu'],
    };
    const allowedTransitions = validTransitions[gameState.screen] || [];
    if (allowedTransitions.includes(newScreen)) {
        gameState.screen = newScreen;
    }
}
export function updateInputState(gameState, input) {
    gameState.input = input;
}
export function updateTargetInfo(gameState) {
    if (!gameState.selectedTarget)
        return;
    const target = gameState.selectedTarget;
    const dist = math.distance(gameState.ship.position, target.position);
    const relVel = math.sub(gameState.ship.velocity, target.velocity);
    const closingSpeed = -math.dot(relVel, math.normalize(math.sub(target.position, gameState.ship.position)));
    gameState.targetDistance = dist;
    gameState.targetClosingSpeed = Math.max(0, closingSpeed);
}
export function calculateGameScore(ship) {
    return ship.score;
}
