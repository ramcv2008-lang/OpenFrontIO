import {
  MessageType,
  PlayerID,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import {
  PUPPET_START_LOYALTY,
  PuppetBlocker,
  puppetBlocker,
} from "@openfront/engine-lib/Puppets";
import { zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { AttackExecution } from "./AttackExecution";
import { fighting } from "./RequestAidExecution";

// Every this many ticks (10 s) a puppet pays tribute and its loyalty moves.
const SLOW_TICKS = 100;
// Every this many ticks (5 s) a puppet looks for its overlord's wars to join.
const WAR_TICKS = 50;
// Share of its gold a puppet pays each time, in %.
const TRIBUTE_PERCENT = 10n;
// Share of its troops a puppet sends into each of its overlord's wars.
const WAR_SHARE = 0.15;

// What the player is told when a country won't become their puppet.
const REFUSAL_MESSAGES: Record<PuppetBlocker, string> = {
  is_human: "events_display.puppet_no_is_human",
  already_puppet: "events_display.puppet_no_already_puppet",
  has_puppets: "events_display.puppet_no_has_puppets",
  you_are_puppet: "events_display.puppet_no_you_are_puppet",
  limit: "events_display.puppet_no_limit",
  too_strong: "events_display.puppet_no_too_strong",
  too_big: "events_display.puppet_no_too_big",
  too_far: "events_display.puppet_no_too_far",
};

/** The countries `p` holds as puppets. */
export function puppetsOf(mg: Game, p: Player): Player[] {
  return mg.players().filter((o) => o.overlord() === p);
}

/** Why `overlord` can't make `target` its puppet now, or null if it can. */
export function canMakePuppet(mg: Game, overlord: Player, target: Player) {
  return puppetBlocker({
    targetIsHuman: target.type() === PlayerType.Human,
    targetHasOverlord: target.overlord() !== null,
    targetHasPuppets: puppetsOf(mg, target).length > 0,
    youHaveOverlord: overlord.overlord() !== null,
    yourPuppets: puppetsOf(mg, overlord).length,
    yourTroops: overlord.troops(),
    theirTroops: target.troops(),
    yourTiles: overlord.numTilesOwned(),
    theirTiles: target.numTilesOwned(),
    inReach: overlord.sharesBorderWith(target) || fighting(overlord, target),
  });
}

/**
 * The player makes a much weaker country their puppet: it stops fighting
 * them, stays allied, pays tribute and joins their wars. It only accepts
 * when the player has at least 3x its troops and 2x its land, and nobody
 * may hold more than 3 puppets.
 */
export class MakePuppetExecution implements Execution {
  private active = true;

  constructor(
    private player: Player,
    private targetID: PlayerID,
  ) {}

  init(mg: Game): void {
    this.active = false;
    if (!mg.hasPlayer(this.targetID) || !this.player.isAlive()) return;
    const target = mg.player(this.targetID);
    if (target === this.player || !target.isAlive()) return;
    const blocker = canMakePuppet(mg, this.player, target);
    if (blocker !== null) {
      mg.displayMessage(
        REFUSAL_MESSAGES[blocker],
        MessageType.ALLIANCE_REJECTED,
        this.player.id(),
        undefined,
        { name: target.displayName() },
        undefined,
        target.id(),
      );
      return;
    }
    // Both sides call off their attacks on each other.
    for (const a of [
      ...this.player.outgoingAttacks(),
      ...target.outgoingAttacks(),
    ]) {
      const t = a.target();
      if (t === target || t === this.player) a.delete();
    }
    if (!target.isAlliedWith(this.player)) {
      mg.createAlliance(this.player, target);
    }
    target.setOverlord(this.player);
    target.setLoyalty(PUPPET_START_LOYALTY);
    // A beaten country starts out neither fond nor bitter.
    target.updateRelation(this.player, -target.opinionOf(this.player));
    mg.addExecution(new PuppetExecution(target, this.player));
    mg.displayMessage(
      "events_display.puppet_made",
      MessageType.ALLIANCE_ACCEPTED,
      this.player.id(),
      undefined,
      { name: target.displayName() },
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
    return MakePuppetExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      targetID: this.targetID,
    });
  }

  restoreSnapshot(s: PuppetOrderState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.targetID = s.targetID;
  }
}

/** The player sets one of their puppets free. It stays an ally. */
export class ReleasePuppetExecution implements Execution {
  private active = true;

  constructor(
    private player: Player,
    private targetID: PlayerID,
  ) {}

  init(mg: Game): void {
    this.active = false;
    if (!mg.hasPlayer(this.targetID)) return;
    const target = mg.player(this.targetID);
    if (target.overlord() !== this.player) return;
    target.setOverlord(null);
    target.updateRelation(this.player, 30);
    mg.displayMessage(
      "events_display.puppet_released",
      MessageType.ALLIANCE_ACCEPTED,
      this.player.id(),
      undefined,
      { name: target.displayName() },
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
    return ReleasePuppetExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      targetID: this.targetID,
    });
  }

  restoreSnapshot(s: PuppetOrderState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.targetID = s.targetID;
  }
}

/**
 * Runs one puppet: keeps the alliance, pays tribute, joins the overlord's
 * wars and tracks loyalty. Loyalty slowly drains on its own, faster when
 * the puppet grows strong next to its overlord, and rises the more the
 * puppet likes its overlord (gifts help). At 0 the puppet breaks free and
 * turns hostile.
 */
export class PuppetExecution implements Execution {
  private active = true;
  private mg: Game;

  constructor(
    private puppet: Player,
    private overlord: Player,
  ) {}

  init(mg: Game): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    const { puppet, overlord } = this;
    if (puppet.overlord() !== overlord) {
      this.active = false;
      return;
    }
    if (!puppet.isAlive() || !overlord.isAlive()) {
      puppet.setOverlord(null);
      this.active = false;
      return;
    }
    const alliance = puppet.allianceWith(overlord);
    if (alliance === null) {
      this.mg.createAlliance(overlord, puppet);
    } else if (alliance.expiresAt() - ticks < SLOW_TICKS * 6) {
      alliance.extend();
    }
    if (ticks % WAR_TICKS === 0) this.joinWars();
    if (ticks % SLOW_TICKS === 0) {
      this.payTribute();
      this.updateLoyalty();
    }
  }

  private payTribute() {
    const gold = (this.puppet.gold() * TRIBUTE_PERCENT) / 100n;
    if (gold <= 0n) return;
    this.overlord.addGold(this.puppet.removeGold(gold));
  }

  private updateLoyalty() {
    const { puppet, overlord } = this;
    // A wish to be free, softened or sharpened by how it feels about you.
    let delta = -1 + puppet.opinionOf(overlord) / 50;
    if (puppet.troops() > overlord.troops() * 0.5) delta -= 3;
    if (puppet.numTilesOwned() > overlord.numTilesOwned() * 0.5) delta -= 2;
    if (puppet.troops() > overlord.troops()) delta -= 5;
    puppet.setLoyalty(puppet.loyalty() + delta);
    if (puppet.loyalty() <= 0) this.breakFree();
  }

  private breakFree() {
    const { puppet, overlord } = this;
    puppet.setOverlord(null);
    const alliance = puppet.allianceWith(overlord);
    if (alliance !== null) alliance.expire();
    puppet.updateRelation(overlord, -100);
    this.mg.displayMessage(
      "events_display.puppet_broke_free",
      MessageType.ALLIANCE_BROKEN,
      overlord.id(),
      undefined,
      { name: puppet.displayName() },
      undefined,
      puppet.id(),
    );
    this.active = false;
  }

  private joinWars() {
    const { puppet, overlord } = this;
    const targets = new Set<Player>();
    for (const a of overlord.outgoingAttacks()) {
      const t = a.target();
      if (!t.isPlayer() || t === puppet) continue;
      targets.add(t as Player);
    }
    for (const t of targets) {
      if (puppet.isAlliedWith(t) || !puppet.sharesBorderWith(t)) continue;
      if (puppet.outgoingAttacks().some((a) => a.target() === t)) continue;
      const troops = Math.floor(puppet.troops() * WAR_SHARE);
      if (troops <= 0) return;
      this.mg.addExecution(new AttackExecution(troops, puppet, t.id()));
    }
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return PuppetExecutionSnapshot.write({
      active: this.active,
      puppet: w.player(this.puppet),
      overlord: w.player(this.overlord),
    });
  }

  restoreSnapshot(s: PuppetState, r: SnapshotReader): void {
    this.active = s.active;
    this.puppet = r.player(s.puppet);
    this.overlord = r.player(s.overlord);
    this.mg = r.game;
  }
}

const PuppetOrderStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  targetID: z.string(),
});
type PuppetOrderState = z.infer<typeof PuppetOrderStateSchema>;

const PuppetStateSchema = z.object({
  active: z.boolean(),
  puppet: zPlayerRef(),
  overlord: zPlayerRef(),
});
type PuppetState = z.infer<typeof PuppetStateSchema>;

export const MakePuppetExecutionSnapshot = execSnapshotType({
  name: "MakePuppet",
  version: 1,
  schema: PuppetOrderStateSchema,
  cls: () => MakePuppetExecution,
});

export const ReleasePuppetExecutionSnapshot = execSnapshotType({
  name: "ReleasePuppet",
  version: 1,
  schema: PuppetOrderStateSchema,
  cls: () => ReleasePuppetExecution,
});

export const PuppetExecutionSnapshot = execSnapshotType({
  name: "Puppet",
  version: 1,
  schema: PuppetStateSchema,
  cls: () => PuppetExecution,
});
