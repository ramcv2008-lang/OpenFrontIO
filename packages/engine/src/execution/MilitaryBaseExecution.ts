import { zFinite, zRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { AttackExecution } from "./AttackExecution";

/** Ticks between checks for attacks near the base. */
export const BASE_CHECK_INTERVAL = 10;
/** Ticks a base waits after pushing back before it can push back again. */
export const BASE_PUSH_COOLDOWN = 50;
/** Share of the garrison sent out to push an attack back. */
export const BASE_PUSH_SHARE = 0.5;
/** Most of the base's capacity that flows in per tick while it refills. */
const REFILL_SHARE_OF_CAPACITY = 1 / 50;
/** Share of the owner's troop cap that bases never draw from. */
export const BASE_FREE_RESERVE = 0.3;
/** Most of the owner's spare free troops that flow in per tick. */
const REFILL_SHARE_OF_FREE = 1 / 20;

/**
 * Runs a military base: it fills its garrison from the owner's free troops,
 * hands the garrison back if the owner removes it, loses it if the base is
 * captured, and pushes back attacks that reach its range.
 */
export class MilitaryBaseExecution implements Execution {
  private mg: Game;
  private active = true;
  private owner: Player;
  private lastPush = -BASE_PUSH_COOLDOWN;

  constructor(private base: Unit) {
    this.owner = base.owner();
  }

  init(mg: Game, ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (!this.base.isActive()) {
      // Removed or destroyed: the troops that are left go home.
      const left = this.base.troops();
      if (left > 0 && this.owner.isAlive()) this.owner.addTroops(left);
      this.base.setTroops(0);
      this.active = false;
      return;
    }
    if (this.base.owner() !== this.owner) {
      // Captured: the old garrison is lost and the new owner starts empty.
      this.base.setTroops(0);
      this.owner = this.base.owner();
    }
    if (this.base.isUnderConstruction()) return;

    this.refill();
    if (ticks % BASE_CHECK_INTERVAL === 0) this.pushBack();
  }

  private capacity(): number {
    return this.mg.config().militaryBaseCapacity(this.base.level());
  }

  private refill(): void {
    const capacity = this.capacity();
    const garrison = this.base.troops();
    if (garrison > capacity) {
      // A level was lost: the extra troops go back to the owner.
      this.owner.addTroops(garrison - capacity);
      this.base.setTroops(capacity);
      return;
    }
    // Bases only take troops above the reserve, so the owner always keeps
    // a free army to use.
    const reserve = this.mg.config().maxTroops(this.owner) * BASE_FREE_RESERVE;
    const free = this.owner.troops() - reserve;
    if (free <= 0) return;
    const move = Math.floor(
      Math.min(
        capacity - garrison,
        capacity * REFILL_SHARE_OF_CAPACITY,
        free * REFILL_SHARE_OF_FREE,
      ),
    );
    if (move < 1) return;
    this.owner.removeTroops(move);
    this.base.setTroops(garrison + move);
  }

  /** The attacker of the nearest incoming attack inside the base's range. */
  private threat(): Player | null {
    const range = this.mg.config().militaryBaseRange();
    const limit = range * range;
    const bx = this.mg.x(this.base.tile());
    const by = this.mg.y(this.base.tile());
    let best: Player | null = null;
    let bestDist = Infinity;
    for (const attack of this.owner.incomingAttacks()) {
      if (!attack.isActive() || attack.retreating()) continue;
      const attacker = attack.attacker();
      if (this.owner.isFriendly(attacker)) continue;
      for (const tile of attack.borderTiles()) {
        const dx = this.mg.x(tile) - bx;
        const dy = this.mg.y(tile) - by;
        const d = dx * dx + dy * dy;
        if (d <= limit && d < bestDist) {
          bestDist = d;
          best = attacker;
        }
      }
    }
    return best;
  }

  private pushBack(): void {
    if (this.mg.ticks() - this.lastPush < BASE_PUSH_COOLDOWN) return;
    const garrison = this.base.troops();
    const troops = Math.floor(garrison * BASE_PUSH_SHARE);
    if (troops < 1) return;
    const attacker = this.threat();
    if (attacker === null) return;

    this.lastPush = this.mg.ticks();
    this.base.setTroops(garrison - troops);
    const range = this.mg.config().militaryBaseRange();
    // The counterattack leans toward the base, so it clears the land the
    // base guards before it spreads out.
    this.mg.addExecution(
      new AttackExecution(troops, this.owner, attacker.id(), null, false, {
        path: [this.mg.x(this.base.tile()), this.mg.y(this.base.tile())],
        width: range * 2,
      }),
    );
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return MilitaryBaseExecutionSnapshot.write({
      active: this.active,
      initialized: this.mg !== undefined,
      base: w.unit(this.base),
      owner: w.player(this.owner),
      lastPush: this.lastPush,
    });
  }

  restoreSnapshot(s: MilitaryBaseState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.initialized) this.mg = r.game;
    this.base = r.unit(s.base);
    this.owner = r.player(s.owner);
    this.lastPush = s.lastPush;
  }
}

const MilitaryBaseStateSchema = z.object({
  active: z.boolean(),
  initialized: z.boolean(),
  base: zRef(),
  owner: zRef(),
  lastPush: zFinite(),
});
type MilitaryBaseState = z.infer<typeof MilitaryBaseStateSchema>;

export const MilitaryBaseExecutionSnapshot = execSnapshotType({
  name: "MilitaryBase",
  version: 1,
  schema: MilitaryBaseStateSchema,
  cls: () => MilitaryBaseExecution,
});
