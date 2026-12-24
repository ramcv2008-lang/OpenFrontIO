import {
  GameType,
  PlayerID,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { GameID } from "@openfront/engine-api/Schemas";
import { zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

/**
 * Singleplayer: the human takes over another country on the map. The country
 * they leave goes back to the computer. If it is the country they first
 * played, it turns defensive: it holds and builds up its land but starts no
 * wars. Any other country they leave plays like a normal nation.
 */
export class SwitchCountryExecution implements Execution {
  private active = true;

  constructor(
    private player: Player,
    private targetID: PlayerID,
    private gameID: GameID,
  ) {}

  init(mg: Game): void {
    this.active = false;
    if (mg.config().gameConfig().gameType !== GameType.Singleplayer) {
      console.warn("switch_country is only for singleplayer games");
      return;
    }
    if (!mg.hasPlayer(this.targetID)) return;
    const target = mg.player(this.targetID);
    if (target === this.player || !target.isAlive()) return;
    if (target.type() === PlayerType.Human) return;
    const clientID = this.player.clientID();
    if (clientID === null) return;

    const home = mg.homePlayerID() ?? this.player.id();
    mg.setHomePlayerID(home);
    if (this.player.isAlive()) {
      mg.convertHumanToNation(
        this.player,
        this.gameID,
        this.player.id() === home,
      );
    } else {
      mg.clearHumanPlayer(this.player);
    }
    mg.takeoverPlayer(target, clientID);
  }

  tick(): void {}

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return SwitchCountryExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      targetID: this.targetID,
      gameID: this.gameID,
    });
  }

  restoreSnapshot(s: SwitchCountryState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.targetID = s.targetID;
    this.gameID = s.gameID;
  }
}

const SwitchCountryStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  targetID: z.string(),
  gameID: z.string(),
});
type SwitchCountryState = z.infer<typeof SwitchCountryStateSchema>;

export const SwitchCountryExecutionSnapshot = execSnapshotType({
  name: "SwitchCountry",
  version: 1,
  schema: SwitchCountryStateSchema,
  cls: () => SwitchCountryExecution,
});
