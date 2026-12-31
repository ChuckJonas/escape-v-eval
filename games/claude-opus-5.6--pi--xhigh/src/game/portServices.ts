import { clamp } from '../core/math.ts';
import type { Game } from './game.ts';
import { install, MODULE_BAYS, netPrice, remove, resaleValue, upgrade } from './upgrades.ts';

/** What a port sells to the ship that stands on it: fuel, repairs, and parts. */
export class PortServices {
  private readonly game: Game;

  constructor(game: Game) {
    this.game = game;
  }

  get fuelPrice(): number {
    return this.game.port?.port!.fuelPrice ?? 0;
  }

  get repairPrice(): number {
    return this.game.port?.port!.repairPrice ?? 0;
  }

  /** The Union sells the last few tonnes on credit, so nobody is stranded at a pump. */
  private get fuelCredit(): number {
    return this.game.ship.fuel < 3 ? Math.max(0, 3 - this.game.ship.fuel) * this.fuelPrice : 0;
  }

  /** Tonnes that the pilot can buy right now, up to a full tank. */
  affordableFuel(): number {
    if (!this.game.port) return 0;
    const room = this.game.ship.stats.fuelCapacity - this.game.ship.fuel;
    const means = Math.max(this.game.money, this.fuelCredit);
    return clamp(means / this.fuelPrice, 0, room);
  }

  buyFuel(tonnes: number): void {
    const amount = Math.min(tonnes, this.affordableFuel());
    this.game.ship.fuel += amount;
    this.game.money -= Math.round(amount * this.fuelPrice);
  }

  affordableRepair(): number {
    if (!this.game.port) return 0;
    return clamp(this.game.money / this.repairPrice, 0, this.game.ship.stats.maxHull - this.game.ship.hull);
  }

  repair(points: number): void {
    const amount = Math.min(points, this.affordableRepair());
    this.game.ship.hull += amount;
    this.game.money -= Math.round(amount * this.repairPrice);
  }

  /** Why a part cannot be bought now, or null when it can. */
  buyProblem(id: string): string | null {
    if (this.game.has(id)) return 'Installed';
    if (upgrade(id).slot === 'module' && this.game.loadout.modules.length >= MODULE_BAYS) return 'No free bay';
    if (netPrice(this.game.loadout, id) > this.game.money) return 'Too expensive';
    return null;
  }

  buy(id: string): void {
    if (this.buyProblem(id)) return;
    this.game.money -= netPrice(this.game.loadout, id);
    install(this.game.loadout, id);
    this.game.applyLoadout();
  }

  sell(id: string): void {
    if (!this.game.has(id) || upgrade(id).price === 0) return;
    this.game.money += resaleValue(id);
    remove(this.game.loadout, id);
    this.game.applyLoadout();
  }
}
