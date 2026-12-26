import {
  MessageType,
  PlayerID,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { renderNumber, renderTroops } from "@openfront/engine-lib/Format";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

export type AidKind = "troops" | "gold";

// Opinion bonus an ally, and a puppet, gives a request.
const ALLY_BONUS = 30;
const PUPPET_BONUS = 40;
// The highest chance (in %) that a country says yes.
const MAX_YES = 90;
// Share of its stock a country gives: at least this, plus up to
// EXTRA_SHARE more the more it likes the asker.
const BASE_SHARE = 0.05;
const EXTRA_SHARE = 0.2;
// How much asking lowers the country's opinion of the asker.
export const ASK_COST_YES = 15;
export const ASK_COST_NO = 5;

/** Whether `a` and `b` are attacking each other right now. */
export function fighting(a: Player, b: Player): boolean {
  return (
    a.outgoingAttacks().some((x) => x.target() === b) ||
    b.outgoingAttacks().some((x) => x.target() === a)
  );
}

/**
 * How willing `giver` is to help `asker`, before luck: its opinion of
 * them, plus a bonus for an ally or its overlord. 0 or less means no.
 */
export function aidWillingness(giver: Player, asker: Player): number {
  if (fighting(giver, asker)) return 0;
  let score = giver.opinionOf(asker);
  if (giver.isAlliedWith(asker)) score += ALLY_BONUS;
  if (giver.overlord() === asker) score += PUPPET_BONUS;
  return Math.max(0, Math.min(100, score));
}

/**
 * The player asks a computer country for troops or gold. It says yes more
 * often the more it likes them; how much it gives grows with that too.
 * Every request costs some of its goodwill, so asking again and again soon
 * gets a no.
 */
export class RequestAidExecution implements Execution {
  private active = true;

  constructor(
    private player: Player,
    private targetID: PlayerID,
    private kind: AidKind,
  ) {}

  init(mg: Game, ticks: number): void {
    this.active = false;
    if (!mg.hasPlayer(this.targetID) || !this.player.isAlive()) return;
    const target = mg.player(this.targetID);
    if (target === this.player || !target.isAlive()) return;
    if (target.type() === PlayerType.Human) return;

    const name = { name: target.displayName() };
    const willing = aidWillingness(target, this.player);
    const random = new PseudoRandom(
      ticks * 7919 + this.player.smallID() * 31 + target.smallID(),
    );
    const yes = random.nextInt(0, 100) < Math.min(MAX_YES, willing);
    if (!yes) {
      target.updateRelation(this.player, -ASK_COST_NO);
      mg.displayMessage(
        fighting(target, this.player)
          ? "events_display.aid_refused_war"
          : "events_display.aid_refused",
        MessageType.ALLIANCE_REJECTED,
        this.player.id(),
        undefined,
        name,
        undefined,
        target.id(),
      );
      return;
    }

    const share = BASE_SHARE + (EXTRA_SHARE * willing) / 100;
    let amount: string;
    if (this.kind === "troops") {
      const troops = target.removeTroops(Math.floor(target.troops() * share));
      this.player.addTroops(troops);
      amount = renderTroops(troops);
    } else {
      const gold = target.removeGold(
        (target.gold() * BigInt(Math.round(share * 1000))) / 1000n,
      );
      this.player.addGold(gold);
      amount = renderNumber(gold);
    }
    target.updateRelation(this.player, -ASK_COST_YES);
    mg.displayMessage(
      this.kind === "troops"
        ? "events_display.aid_troops_given"
        : "events_display.aid_gold_given",
      MessageType.DONATION_RECEIVED,
      this.player.id(),
      undefined,
      { ...name, amount },
      undefined,
      target.id(),
    );
  }

  tick(): void {}

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return RequestAidExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      targetID: this.targetID,
      kind: this.kind,
    });
  }

  restoreSnapshot(s: RequestAidState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.targetID = s.targetID;
    this.kind = s.kind;
  }
}

const RequestAidStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  targetID: z.string(),
  kind: z.enum(["troops", "gold"]),
});
type RequestAidState = z.infer<typeof RequestAidStateSchema>;

export const RequestAidExecutionSnapshot = execSnapshotType({
  name: "RequestAid",
  version: 1,
  schema: RequestAidStateSchema,
  cls: () => RequestAidExecution,
});
