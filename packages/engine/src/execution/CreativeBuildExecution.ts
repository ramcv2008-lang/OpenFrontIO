import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Structures, UnitType } from "@openfront/engine-api/game/GameTypes";
import { zInt, zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { structureExecution } from "./ConstructionExecution";
import { terraformAllowed } from "./TerraformExecution";

/**
 * Creative mode's universal building: the player puts a building on any
 * country's land, for free and at once. The building belongs to the country
 * that owns the tile, not to the player. Building next to one of that
 * country's buildings of the same kind raises its level instead, like a
 * normal build.
 */
export class CreativeBuildExecution implements Execution {
  private active = true;

  constructor(
    private player: Player,
    private unitType: UnitType,
    private tile: TileRef,
  ) {}

  init(mg: Game): void {
    this.active = false;
    if (!terraformAllowed(mg)) {
      console.warn("creative_build intent in a game that does not allow it");
      return;
    }
    if (!this.player.isAlive()) return;
    if (!Structures.has(this.unitType)) return;
    if (!mg.isValidRef(this.tile) || !mg.isLand(this.tile)) return;
    if (mg.config().isUnitDisabled(this.unitType)) return;
    const owner = mg.owner(this.tile);
    if (!owner.isPlayer()) return;

    const existing = this.unitToUpgrade(mg, owner);
    if (existing !== null) {
      existing.increaseLevel();
      return;
    }
    const spawn = owner.canBuild(this.unitType, this.tile, null, true);
    if (spawn === false) return;
    const unit = owner.buildUnit(this.unitType, spawn, {}, true);
    mg.addExecution(structureExecution(unit));
  }

  private unitToUpgrade(mg: Game, owner: Player): Unit | null {
    if (!mg.config().unitInfo(this.unitType).upgradable) return null;
    let best: Unit | null = null;
    let bestDist = Infinity;
    for (const { unit, distSquared } of mg.nearbyUnits(
      this.tile,
      mg.config().structureMinDist(),
      this.unitType,
    )) {
      if (unit.owner() !== owner || unit.isMarkedForDeletion()) continue;
      if (distSquared < bestDist) {
        best = unit;
        bestDist = distSquared;
      }
    }
    return best;
  }

  tick(): void {}

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return CreativeBuildExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      unitType: this.unitType,
      tile: this.tile,
    });
  }

  restoreSnapshot(s: CreativeBuildState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.unitType = s.unitType;
    this.tile = s.tile;
  }
}

const CreativeBuildStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  unitType: z.enum(UnitType),
  tile: zInt(),
});
type CreativeBuildState = z.infer<typeof CreativeBuildStateSchema>;

export const CreativeBuildExecutionSnapshot = execSnapshotType({
  name: "CreativeBuild",
  version: 1,
  schema: CreativeBuildStateSchema,
  cls: () => CreativeBuildExecution,
});
