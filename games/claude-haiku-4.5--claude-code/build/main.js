import { createInitialState } from './game/state.js';
import { updateGameState } from './game/game-loop.js';
import { InputManager } from './input/input-manager.js';
import { Renderer } from './rendering/renderer.js';
class EscapeV {
    constructor() {
        this.gameState = createInitialState();
        this.inputManager = new InputManager();
        this.renderer = new Renderer('game-canvas');
        this.lastInputState = {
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
        };
        this.startGameLoop();
    }
    startGameLoop() {
        const targetFPS = 60;
        const frameTime = 1000 / targetFPS;
        let lastTime = performance.now();
        const loop = (currentTime) => {
            const deltaTime = Math.min(currentTime - lastTime, frameTime) / 1000;
            lastTime = currentTime;
            // Update input
            const input = this.inputManager.getInputState();
            // Clear action states that are single-frame
            input.actions.pause = !this.lastInputState.actions.pause && input.actions.pause;
            input.actions.map = !this.lastInputState.actions.map && input.actions.map;
            input.actions.land = !this.lastInputState.actions.land && input.actions.land;
            input.actions.nextTarget = !this.lastInputState.actions.nextTarget && input.actions.nextTarget;
            // Update game state
            updateGameState(this.gameState, input, deltaTime);
            // Render
            this.renderer.render(this.gameState);
            // Store for next frame
            this.lastInputState = { ...input };
            requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
    }
}
// Start game when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        new EscapeV();
    });
}
else {
    new EscapeV();
}
