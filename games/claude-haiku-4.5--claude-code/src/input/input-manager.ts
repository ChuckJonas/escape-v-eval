import { InputState } from '../types.js';

export class InputManager {
  private keyStates: Map<string, boolean> = new Map();
  private touchStates: Map<string, boolean> = new Map();

  private mouseX = 0;
  private mouseY = 0;

  constructor() {
    this.setupKeyboardListeners();
    this.setupTouchListeners();
  }

  private setupKeyboardListeners(): void {
    document.addEventListener('keydown', (e) => {
      this.keyStates.set(e.code, true);
      e.preventDefault();
    });

    document.addEventListener('keyup', (e) => {
      this.keyStates.set(e.code, false);
      e.preventDefault();
    });
  }

  private setupTouchListeners(): void {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    if (!canvas) return;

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

  private handleTouchInput(e: TouchEvent): void {
    // Will be implemented for mobile controls
  }

  getInputState(): InputState {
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

  private getSteerInput(): number {
    let steer = 0;
    if (this.isKeyPressed('ArrowLeft')) steer -= 1;
    if (this.isKeyPressed('ArrowRight')) steer += 1;
    return steer;
  }

  private isKeyJustPressed(code: string): boolean {
    // For simplicity, treat as pressed this frame
    return this.isKeyPressed(code);
  }

  private isKeyPressed(code: string): boolean {
    return this.keyStates.get(code) || false;
  }
}
