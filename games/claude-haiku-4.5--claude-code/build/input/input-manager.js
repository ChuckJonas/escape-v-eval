export class InputManager {
    constructor() {
        this.keyStates = new Map();
        this.touchStates = new Map();
        this.mouseX = 0;
        this.mouseY = 0;
        this.setupKeyboardListeners();
        this.setupTouchListeners();
    }
    setupKeyboardListeners() {
        document.addEventListener('keydown', (e) => {
            this.keyStates.set(e.code, true);
            e.preventDefault();
        });
        document.addEventListener('keyup', (e) => {
            this.keyStates.set(e.code, false);
            e.preventDefault();
        });
    }
    setupTouchListeners() {
        const canvas = document.getElementById('game-canvas');
        if (!canvas)
            return;
        canvas.addEventListener('touchstart', (e) => {
            this.handleTouchInput(e);
        });
        canvas.addEventListener('touchmove', (e) => {
            this.handleTouchInput(e);
        });
        canvas.addEventListener('touchend', (e) => {
            this.handleTouchInput(e);
        });
        canvas.addEventListener('mousemove', (e) => {
            this.mouseX = e.clientX;
            this.mouseY = e.clientY;
        });
    }
    handleTouchInput(e) {
        // Will be implemented for mobile controls
    }
    getInputState() {
        return {
            steer: this.getSteerInput(),
            accelerate: 0,
            mainEngine: this.isKeyPressed('Space'),
            stabilizer: !this.keyStates.get('KeyS'), // Toggle is handled in game logic
            timeWarp: this.isKeyPressed('KeyW'),
            prograde: this.isKeyPressed('ArrowUp'),
            retrograde: this.isKeyPressed('ArrowDown'),
            actions: {
                scan: false,
                map: this.isKeyJustPressed('Tab'),
                nextTarget: this.isKeyJustPressed('Tab'),
                toggleGuidance: this.isKeyJustPressed('KeyT'),
                viewSystem: this.isKeyPressed('KeyV'),
                land: this.isKeyJustPressed('Enter'),
                pause: this.isKeyJustPressed('Escape'),
            },
        };
    }
    getSteerInput() {
        let steer = 0;
        if (this.isKeyPressed('ArrowLeft'))
            steer -= 1;
        if (this.isKeyPressed('ArrowRight'))
            steer += 1;
        return steer;
    }
    isKeyJustPressed(code) {
        // For simplicity, treat as pressed this frame
        return this.isKeyPressed(code);
    }
    isKeyPressed(code) {
        return this.keyStates.get(code) || false;
    }
}
