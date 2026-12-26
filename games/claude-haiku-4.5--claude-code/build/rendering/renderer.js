import * as math from '../core/math.js';
import * as physics from '../core/physics.js';
export class Renderer {
    constructor(canvasId) {
        this.zoom = 1e-9;
        this.cameraX = 0;
        this.cameraY = 0;
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());
    }
    resizeCanvas() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }
    worldToScreen(worldPos) {
        // Camera is centered on cameraX, cameraY
        const screenX = this.canvas.width / 2 + (worldPos.x - this.cameraX) * this.zoom;
        const screenY = this.canvas.height / 2 + (worldPos.y - this.cameraY) * this.zoom;
        return math.vec(screenX, screenY);
    }
    render(gameState) {
        const ship = gameState.ship;
        // Update camera position to follow ship
        this.cameraX = ship.position.x;
        this.cameraY = ship.position.y;
        // Clear canvas
        this.ctx.fillStyle = '#000814';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        // Draw starfield
        this.drawStarfield();
        // Auto-zoom based on target distance
        if (gameState.selectedTarget && gameState.targetDistance > 1e7) {
            // Show target comfortably on screen (use ~30% of screen for view distance)
            const viewDistance = gameState.targetDistance * 1.5;
            this.zoom = (this.canvas.width * 0.3) / viewDistance;
        }
        else if (gameState.selectedTarget) {
            // Close view - show area around target with enough margin to see nearby objects
            const target = gameState.selectedTarget;
            const viewDistance = Math.max(target.radius * 50, 1e8);
            this.zoom = (this.canvas.width * 0.3) / viewDistance;
        }
        else {
            this.zoom = 1e-9;
        }
        // Draw bodies
        for (const body of gameState.currentSystem.bodies) {
            this.drawBody(body, gameState);
        }
        // Draw trajectory
        this.drawTrajectory(gameState);
        // Draw ship
        this.drawShip(gameState.ship);
        // Draw HUD
        this.drawHUD(gameState);
        // Draw screens
        if (gameState.screen === 'map') {
            this.drawMapScreen(gameState);
        }
        else if (gameState.screen === 'landed') {
            this.drawLandedScreen(gameState);
        }
        else if (gameState.screen === 'paused') {
            this.drawPausedScreen(gameState);
        }
        else if (gameState.screen === 'gameover') {
            this.drawGameoverScreen(gameState);
        }
    }
    drawStarfield() {
        this.ctx.fillStyle = '#ffffff';
        this.ctx.globalAlpha = 0.5;
        for (let i = 0; i < 100; i++) {
            const x = Math.sin(i * 123.456) * this.canvas.width;
            const y = Math.cos(i * 234.567) * this.canvas.height;
            const size = Math.abs(Math.sin(i)) * 2;
            this.ctx.fillRect(x, y, size, size);
        }
        this.ctx.globalAlpha = 1;
    }
    drawBody(body, gameState) {
        const screenPos = this.worldToScreen(body.position);
        const isTarget = body === gameState.selectedTarget;
        // Minimum size of 10 pixels, scale by zoom
        const minRadius = Math.max(10, body.radius * this.zoom);
        // Draw body
        this.ctx.fillStyle = body.color;
        this.ctx.beginPath();
        this.ctx.arc(screenPos.x, screenPos.y, minRadius, 0, Math.PI * 2);
        this.ctx.fill();
        // Draw glow for stars
        if (body.type === 'star') {
            this.ctx.fillStyle = `rgba(255, 165, 0, 0.1)`;
            this.ctx.beginPath();
            this.ctx.arc(screenPos.x, screenPos.y, minRadius * 2, 0, Math.PI * 2);
            this.ctx.fill();
        }
        // Draw label
        if (this.zoom > 1e-10) {
            this.ctx.fillStyle = '#FFFFFF';
            this.ctx.font = 'bold 14px monospace';
            this.ctx.textAlign = 'center';
            this.ctx.fillText(body.name, screenPos.x, screenPos.y - minRadius - 15);
        }
        // Draw target reticle
        if (isTarget && body.type !== 'star') {
            this.ctx.strokeStyle = '#00FF00';
            this.ctx.lineWidth = 2;
            this.ctx.beginPath();
            this.ctx.arc(screenPos.x, screenPos.y, minRadius * 1.5, 0, Math.PI * 2);
            this.ctx.stroke();
        }
    }
    drawTrajectory(gameState) {
        const traj = physics.predictTrajectory(gameState.ship, gameState.currentSystem.bodies, 50);
        this.ctx.strokeStyle = 'rgba(0, 255, 0, 0.3)';
        this.ctx.lineWidth = 2;
        this.ctx.beginPath();
        for (let i = 0; i < traj.length; i++) {
            const screenPos = this.worldToScreen(traj[i].position);
            if (i === 0) {
                this.ctx.moveTo(screenPos.x, screenPos.y);
            }
            else {
                this.ctx.lineTo(screenPos.x, screenPos.y);
            }
        }
        this.ctx.stroke();
    }
    drawShip(ship) {
        const screenPos = this.worldToScreen(ship.position);
        const shipSize = Math.max(15, 1000 * this.zoom);
        this.ctx.save();
        this.ctx.translate(screenPos.x, screenPos.y);
        this.ctx.rotate(ship.rotation);
        // Ship body
        this.ctx.fillStyle = '#FF6B6B';
        this.ctx.beginPath();
        this.ctx.moveTo(shipSize, 0);
        this.ctx.lineTo(-shipSize, -shipSize * 0.75);
        this.ctx.lineTo(-shipSize * 0.25, 0);
        this.ctx.lineTo(-shipSize, shipSize * 0.75);
        this.ctx.closePath();
        this.ctx.fill();
        // Engine flame
        if (ship.enginePower > 0) {
            this.ctx.fillStyle = `rgba(255, 165, 0, ${ship.enginePower * 0.8})`;
            this.ctx.beginPath();
            this.ctx.moveTo(-shipSize * 0.25, 0);
            this.ctx.lineTo(-shipSize - ship.enginePower * shipSize * 1.5, -shipSize * 0.5);
            this.ctx.lineTo(-shipSize - ship.enginePower * shipSize * 1.5, shipSize * 0.5);
            this.ctx.closePath();
            this.ctx.fill();
        }
        this.ctx.restore();
    }
    drawHUD(gameState) {
        this.ctx.fillStyle = '#FFFFFF';
        this.ctx.font = 'bold 20px monospace';
        this.ctx.textAlign = 'left';
        const ship = gameState.ship;
        const y0 = 30;
        const lineHeight = 25;
        // Top left info
        this.ctx.fillText(`FUEL: ${Math.round(ship.fuel)}/${ship.fuelCapacity}`, 20, y0);
        this.ctx.fillText(`HULL: ${Math.round(ship.hull)}/${ship.hullMax}`, 20, y0 + lineHeight);
        this.ctx.fillText(`SPEED: ${Math.round(math.length(ship.velocity))} m/s`, 20, y0 + lineHeight * 2);
        this.ctx.fillText(`ALT: ${gameState.selectedTarget ? Math.round(gameState.targetDistance) : 'N/A'} m`, 20, y0 + lineHeight * 3);
        // Top center - target info
        this.ctx.textAlign = 'center';
        if (gameState.selectedTarget) {
            this.ctx.fillText(gameState.selectedTarget.name, this.canvas.width / 2, y0);
            this.ctx.fillText(`Distance: ${(gameState.targetDistance / 1e9).toFixed(1)} Mm`, this.canvas.width / 2, y0 + lineHeight);
            this.ctx.fillText(`Closing: ${Math.round(gameState.targetClosingSpeed)} m/s`, this.canvas.width / 2, y0 + lineHeight * 2);
        }
        // Bottom left - status
        this.ctx.textAlign = 'left';
        this.ctx.fillText(gameState.stabilizer ? 'STABILIZER: ON' : 'STABILIZER: OFF', 20, this.canvas.height - 20);
        // Score
        this.ctx.textAlign = 'right';
        this.ctx.fillText(`SCORE: ${gameState.totalScore}`, this.canvas.width - 20, y0);
    }
    drawMapScreen(gameState) {
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.fillStyle = '#FFFFFF';
        this.ctx.font = 'bold 24px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.fillText('SYSTEM MAP', this.canvas.width / 2, 50);
        this.ctx.font = 'bold 16px monospace';
        this.ctx.fillText('Press TAB or ESC to close', this.canvas.width / 2, this.canvas.height - 30);
    }
    drawLandedScreen(gameState) {
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.fillStyle = '#FFFFFF';
        this.ctx.font = 'bold 32px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.fillText('LANDED AT STATION', this.canvas.width / 2, 80);
        if (gameState.ship.landedOn) {
            this.ctx.font = 'bold 24px Arial';
            this.ctx.fillText(gameState.ship.landedOn.name, this.canvas.width / 2, 140);
        }
        // Status
        this.ctx.font = '18px monospace';
        this.ctx.textAlign = 'left';
        const statusX = 100;
        const statusY = 220;
        this.ctx.fillText(`FUEL: ${Math.round(gameState.ship.fuel)}/${gameState.ship.fuelCapacity}`, statusX, statusY);
        this.ctx.fillText(`HULL: ${Math.round(gameState.ship.hull)}/${gameState.ship.hullMax}`, statusX, statusY + 40);
        this.ctx.fillText(`MONEY: ${Math.round(gameState.ship.score)}`, statusX, statusY + 80);
        // Options
        this.ctx.font = '16px monospace';
        this.ctx.textAlign = 'center';
        this.ctx.fillText('[R] Refuel | [P] Repair | [U] Upgrades | [L] Launch', this.canvas.width / 2, this.canvas.height - 100);
        this.ctx.fillText('Press SPACE to continue flying', this.canvas.width / 2, this.canvas.height - 50);
    }
    drawPausedScreen(gameState) {
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.fillStyle = '#FFFFFF';
        this.ctx.font = 'bold 48px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.fillText('PAUSED', this.canvas.width / 2, this.canvas.height / 2);
        this.ctx.font = '20px monospace';
        this.ctx.fillText('Press ESC to resume', this.canvas.width / 2, this.canvas.height / 2 + 60);
    }
    drawGameoverScreen(gameState) {
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.fillStyle = '#FF0000';
        this.ctx.font = 'bold 48px Arial';
        this.ctx.textAlign = 'center';
        this.ctx.fillText('SHIP DESTROYED', this.canvas.width / 2, this.canvas.height / 2 - 100);
        this.ctx.fillStyle = '#FFFFFF';
        this.ctx.font = 'bold 32px Arial';
        this.ctx.fillText(`FINAL SCORE: ${gameState.totalScore}`, this.canvas.width / 2, this.canvas.height / 2 + 50);
        this.ctx.font = '20px monospace';
        this.ctx.fillText('Press ESC to return to menu', this.canvas.width / 2, this.canvas.height / 2 + 150);
    }
}
