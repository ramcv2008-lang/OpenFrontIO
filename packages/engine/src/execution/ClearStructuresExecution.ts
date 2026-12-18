import { Structures } from "@openfront/engine-api/game/GameTypes";
import { tileInOutline } from "@openfront/engine-lib/game/Outline";
import { zInt, zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { terraformAllowed } from "./TerraformExecution";

/**
 * Removes every building (cities, ports, factories, defense posts, SAM
 * launchers, missile silos), whoever owns it, inside an outline the player
 * drew. Only in games that allow terraforming.
 */
export class ClearStructuresExecution implements Execution {
  private active = true;

  constructor(
    private player: Player,
    private outline: number[],
  ) {}

  init(mg: Game): void {
    this.active = false;
    if (!terraformAllowed(mg)) {
      console.warn("clear_structures intent in a game that does not allow it");
      return;
    }
    if (!this.player.isAlive()) return;
    const doomed = mg
      .units(Structures.types)
      .filter((u) =>
        tileInOutline(this.outline, mg.x(u.tile()), mg.y(u.tile())),
      );
    for (const unit of doomed) {
      if (unit.isActive()) unit.delete(false);
    }
  }

  tick(): void {}

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return ClearStructuresExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      outline: this.outline,
    });
  }

  restoreSnapshot(s: ClearStructuresState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.outline = s.outline;
  }
}

const ClearStructuresStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  outline: z.array(zInt()),
});
type ClearStructuresState = z.infer<typeof ClearStructuresStateSchema>;

export const ClearStructuresExecutionSnapshot = execSnapshotType({
  name: "ClearStructures",
  version: 1,
  schema: ClearStructuresStateSchema,
  cls: () => ClearStructuresExecution,
});
