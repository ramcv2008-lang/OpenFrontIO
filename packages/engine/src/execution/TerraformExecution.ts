import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { zInt, zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

export type TerraformTerrain = "water" | "plains" | "highland" | "mountain";

// Authored terrain bytes (EditorCommands' AuthoredTerrain): water is 0, land
// is 0x80 | elevation. Plains are below 10, highland below 20, mountain up
// to 30.
const TERRAIN_BYTE: Record<TerraformTerrain, number> = {
  water: 0,
  plains: 0x80 | 4,
  highland: 0x80 | 14,
  mountain: 0x80 | 24,
};

export function terraformAllowed(mg: Game): boolean {
  return mg.config().gameConfig().terraforming === true;
}

/**
 * Which tiles the player may reshape: their own land, unowned land and
 * water. Never another player's land, never impassable terrain.
 */
export function canTerraform(mg: Game, player: Player, tile: TileRef): boolean {
  if (!mg.isValidRef(tile)) return false;
  if (mg.isLand(tile) && mg.isImpassable(tile)) return false;
  const owner = mg.owner(tile);
  return !owner.isPlayer() || owner === player;
}

/**
 * Reshapes the tiles the player painted, with the scenario editor's terrain
 * edit. A tile that turns from land to water loses its owner and what
 * stands on it; one that turns from water to land becomes the player's.
 * Tiles holding another player's units are left alone.
 */
export class TerraformExecution implements Execution {
  private active = true;

  constructor(
    private player: Player,
    private tiles: TileRef[],
    private terrain: TerraformTerrain,
  ) {}

  init(mg: Game): void {
    this.active = false;
    if (!terraformAllowed(mg)) {
      console.warn("terraform intent in a game that does not allow it");
      return;
    }
    if (!this.player.isAlive()) return;
    const value = TERRAIN_BYTE[this.terrain];
    if (value === undefined) return;
    const toLand = value !== 0;

    const candidates = new Set<TileRef>();
    for (const tile of this.tiles) {
      if (canTerraform(mg, this.player, tile)) candidates.add(tile);
    }
    // A tile that changes between land and water loses what stands on it.
    const kindChanged = new Set<TileRef>();
    for (const tile of candidates) {
      if (mg.isLand(tile) !== toLand) kindChanged.add(tile);
    }
    if (kindChanged.size > 0) {
      const units = mg.units().filter((u) => kindChanged.has(u.tile()));
      for (const unit of units) {
        if (unit.owner() !== this.player) {
          kindChanged.delete(unit.tile());
          candidates.delete(unit.tile());
        }
      }
      for (const unit of units) {
        if (unit.isActive() && kindChanged.has(unit.tile())) {
          unit.delete(false);
        }
      }
      if (!toLand) {
        for (const tile of kindChanged) {
          if (mg.owner(tile) === this.player) this.player.relinquish(tile);
        }
      }
    }
    if (candidates.size === 0) return;

    const tiles = [...candidates];
    mg.setTerrain(
      tiles,
      tiles.map(() => value),
    );
    if (toLand) {
      for (const tile of kindChanged) {
        if (!mg.hasOwner(tile)) this.player.conquer(tile);
      }
    }
    // A port needs a shore, which the edit can take away.
    for (const port of mg.units(UnitType.Port)) {
      if (!mg.isShore(port.tile())) port.delete(false);
    }
    mg.endTerrainEdit();
    if (kindChanged.size > 0) mg.rebuildWaterGraph();
  }

  tick(): void {}

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return TerraformExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      tiles: this.tiles,
      terrain: this.terrain,
    });
  }

  restoreSnapshot(s: TerraformState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.tiles = s.tiles;
    this.terrain = s.terrain;
  }
}

const TerraformStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  tiles: z.array(zInt()),
  terrain: z.enum(["water", "plains", "highland", "mountain"]),
});
type TerraformState = z.infer<typeof TerraformStateSchema>;

export const TerraformExecutionSnapshot = execSnapshotType({
  name: "Terraform",
  version: 1,
  schema: TerraformStateSchema,
  cls: () => TerraformExecution,
});
