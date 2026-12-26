import * as physics from '../core/physics.js';
import * as math from '../core/math.js';
import { updateTargetInfo } from './state.js';
const DT = 0.016; // 60 FPS
let accumulator = 0;
export function updateGameState(gameState, input, deltaTime) {
    gameState.input = input;
    // Handle pause/menu
    if (input.actions.pause) {
        gameState.screen = gameState.screen === 'paused' ? 'flying' : 'paused';
        input.actions.pause = false;
        return;
    }
    if (gameState.screen !== 'flying') {
        return;
    }
    // Handle map toggle
    if (input.actions.map) {
        gameState.screen = 'map';
        input.actions.map = false;
        return;
    }
    // Handle landing
    if (input.actions.land) {
        if (gameState.selectedTarget && gameState.selectedTarget.type !== 'star') {
            const dist = math.distance(gameState.ship.position, gameState.selectedTarget.position);
            if (dist < gameState.selectedTarget.radius * 2) {
                gameState.screen = 'landed';
                gameState.ship.landed = true;
                gameState.ship.landedOn = gameState.selectedTarget;
                gameState.ship.velocity = math.vec(0, 0);
                gameState.ship.angularVelocity = 0;
                input.actions.land = false;
                return;
            }
        }
    }
    // Update ship physics
    updateShipPhysics(gameState, input);
    // Update target info
    updateTargetInfo(gameState);
    // Check for collisions
    checkCollisions(gameState);
}
function updateShipPhysics(gameState, input) {
    const ship = gameState.ship;
    const bodies = gameState.currentSystem.bodies;
    // Calculate control inputs
    let rcsInput = input.steer;
    // Stabilizer: damp rotation when no input
    if (gameState.stabilizer && Math.abs(input.steer) < 0.1) {
        const dampFactor = 0.95;
        ship.angularVelocity *= dampFactor;
    }
    // Prograde/retrograde pointing
    if (input.prograde) {
        const targetAngle = math.angle(ship.velocity);
        const angleDiff = math.angleDiff(ship.rotation, targetAngle);
        rcsInput = math.clamp(angleDiff * 2, -1, 1);
    }
    else if (input.retrograde) {
        const targetAngle = math.angle(ship.velocity) + Math.PI;
        const angleDiff = math.angleDiff(ship.rotation, targetAngle);
        rcsInput = math.clamp(angleDiff * 2, -1, 1);
    }
    else {
        rcsInput = input.steer;
    }
    // Main engine thrust
    let engineThrust = 0;
    if (input.mainEngine && ship.fuel > 0) {
        engineThrust = 1;
        ship.enginePower = Math.min(ship.enginePower + 0.1, 1);
    }
    else {
        ship.enginePower = Math.max(ship.enginePower - 0.05, 0);
    }
    // Update physics
    const controlThrust = math.vec(0, engineThrust * ship.enginePower);
    physics.updateShip(ship, DT, bodies, controlThrust, rcsInput);
    // Keep ship within reasonable bounds
    const maxDist = 1e12;
    const dist = math.length(ship.position);
    if (dist > maxDist) {
        ship.position = math.mul(math.normalize(ship.position), maxDist);
    }
}
function checkCollisions(gameState) {
    const ship = gameState.ship;
    const bodies = gameState.currentSystem.bodies;
    for (const body of bodies) {
        const collision = physics.checkCollision(ship.position, 500, // Ship collision radius
        body);
        if (collision.collided) {
            // Impact damage
            const impactForce = math.length(ship.velocity);
            const damage = Math.max(0, (impactForce - 50) / 10);
            ship.hull -= damage;
            if (ship.hull <= 0) {
                gameState.screen = 'gameover';
            }
            // Bounce back
            const normal = math.normalize(math.sub(ship.position, body.position));
            const bounceVel = math.mul(normal, 50);
            ship.velocity = bounceVel;
            ship.position = math.add(body.position, math.mul(normal, body.radius + 1000));
            break;
        }
    }
}
export function render(gameState, ctx, canvas, camera) {
    // This will be called by the main renderer
}
