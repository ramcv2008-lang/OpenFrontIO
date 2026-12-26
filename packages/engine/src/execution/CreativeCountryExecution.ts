import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  PlayerID,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { GameID } from "@openfront/engine-api/Schemas";
import {
  zPlayerRef,
  zTile,
  zTiles,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { AttackExecution } from "./AttackExecution";
import { cleanCountryName, createBreakawayNation } from "./SecessionExecution";
import { terraformAllowed } from "./TerraformExecution";

// Creative mode's country tools. Each one acts once, the moment it starts.

/** Radius, in tiles, of a country placed with "place a country". */
export const SPAWN_RADIUS = 5;
/** Troops a placed country starts with, on top of what its land brings. */
export const SPAWN_TROOPS = 50_000;
/** Share of their troops each side sends when forced into war. */
const WAR_SHARE = 0.3;

const HEX_COLOR = /^#[0-9a-f]{6}$/;

abstract class OneShot implements Execution {
  protected active = true;

  abstract init(mg: Game, ticks: number): void;

  tick(): void {}

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  abstract snapshot(w: SnapshotWriter): ExecRecord;
}

/** Renames and/or recolours any country. An empty name keeps the old one. */
export class EditCountryExecution extends OneShot {
  constructor(
    private player: Player,
    private targetID: PlayerID,
    private name: string,
    private color: string | null,
  ) {
    super();
  }

  init(mg: Game): void {
    this.active = false;
    if (!terraformAllowed(mg) || !mg.hasPlayer(this.targetID)) return;
    const target = mg.player(this.targetID);
    const name = cleanCountryName(this.name);
    if (name !== "" && name !== target.name()) {
      const i = target.info();
      const info = new PlayerInfo(
        name,
        i.playerType,
        i.clientID,
        i.id,
        i.isLobbyCreator,
        i.clanTag,
        i.friends,
        i.teamIndex,
        i.nationFlag,
      );
      if (target.type() === PlayerType.Nation) mg.setNationInfo(target, info);
      else target.setPlayerInfo(info);
    }
    const color = this.color?.toLowerCase() ?? null;
    if (color === null || HEX_COLOR.test(color)) target.setColor(color);
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return EditCountryExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      targetID: this.targetID,
      name: this.name,
      color: this.color,
    });
  }

  restoreSnapshot(s: EditCountryState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.targetID = s.targetID;
    this.name = s.name;
    this.color = s.color;
  }
}

/**
 * Hands painted land straight to a country, or frees it when `ownerID` is
 * null. No war needed. A human always keeps at least one tile.
 */
export class PaintOwnerExecution extends OneShot {
  constructor(
    private player: Player,
    private tiles: TileRef[],
    private ownerID: PlayerID | null,
  ) {
    super();
  }

  init(mg: Game): void {
    this.active = false;
    if (!terraformAllowed(mg)) return;
    let owner: Player | null = null;
    if (this.ownerID !== null) {
      if (!mg.hasPlayer(this.ownerID)) return;
      owner = mg.player(this.ownerID);
      if (!owner.isAlive()) return;
    }
    const changed = new Set<TileRef>();
    for (const t of new Set(this.tiles)) {
      if (!mg.isValidRef(t) || !mg.isLand(t) || mg.isImpassable(t)) continue;
      const was = mg.owner(t);
      if (was === owner) continue;
      if (was.isPlayer()) {
        const p = was as Player;
        if (p.type() === PlayerType.Human && p.numTilesOwned() <= 1) continue;
      } else if (owner === null) continue;
      if (owner !== null) owner.conquer(t);
      else (was as Player).relinquish(t);
      changed.add(t);
    }
    if (changed.size === 0) return;
    // Buildings go with the land; on freed land they are torn down.
    for (const u of mg.units()) {
      if (!changed.has(u.tile()) || !u.isActive() || u.owner() === owner) {
        continue;
      }
      if (owner !== null) owner.captureUnit(u);
      else u.delete(false);
    }
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return PaintOwnerExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      tiles: Uint32Array.from(this.tiles),
      ownerID: this.ownerID,
    });
  }

  restoreSnapshot(s: PaintOwnerState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.tiles = Array.from(s.tiles);
    this.ownerID = s.ownerID;
  }
}

/**
 * Places a brand-new country, a small round patch of land around `tile`,
 * free land or anyone's. It is friendly to the player like any new country.
 */
export class SpawnCountryExecution extends OneShot {
  constructor(
    private gameID: GameID,
    private player: Player,
    private tile: TileRef,
    private name: string,
  ) {
    super();
  }

  init(mg: Game, ticks: number): void {
    this.active = false;
    if (!terraformAllowed(mg) || !mg.isValidRef(this.tile)) return;
    const cx = mg.x(this.tile);
    const cy = mg.y(this.tile);
    const region: TileRef[] = [];
    const r2 = SPAWN_RADIUS * SPAWN_RADIUS;
    for (let dy = -SPAWN_RADIUS; dy <= SPAWN_RADIUS; dy++) {
      for (let dx = -SPAWN_RADIUS; dx <= SPAWN_RADIUS; dx++) {
        if (dx * dx + dy * dy > r2) continue;
        if (!mg.isValidCoord(cx + dx, cy + dy)) continue;
        region.push(mg.ref(cx + dx, cy + dy));
      }
    }
    createBreakawayNation(
      mg,
      this.gameID,
      region,
      ticks * 7919 + this.player.smallID() + 17,
      {
        parent: null,
        name: this.name,
        includeFree: true,
        extraTroops: SPAWN_TROOPS,
      },
    );
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return SpawnCountryExecutionSnapshot.write({
      active: this.active,
      gameID: this.gameID,
      player: w.player(this.player),
      tile: this.tile,
      name: this.name,
    });
  }

  restoreSnapshot(s: SpawnCountryState, r: SnapshotReader): void {
    this.active = s.active;
    this.gameID = s.gameID;
    this.player = r.player(s.player);
    this.tile = s.tile;
    this.name = s.name;
  }
}

export type ForcedRelation = "war" | "peace";

/**
 * Makes two countries fight (alliance broken, each hates the other, and
 * the stronger attacks if they share a border) or makes peace (attacks called off,
 * allied).
 */
export class ForceRelationExecution extends OneShot {
  constructor(
    private player: Player,
    private aID: PlayerID,
    private bID: PlayerID,
    private mode: ForcedRelation,
  ) {
    super();
  }

  init(mg: Game): void {
    this.active = false;
    if (!terraformAllowed(mg)) return;
    if (!mg.hasPlayer(this.aID) || !mg.hasPlayer(this.bID)) return;
    const a = mg.player(this.aID);
    const b = mg.player(this.bID);
    if (a === b || !a.isAlive() || !b.isAlive()) return;
    if (this.mode === "war") {
      const alliance = a.allianceWith(b);
      if (alliance !== null) alliance.expire();
      // Puppets go free when forced to fight their overlord.
      if (a.overlord() === b) a.setOverlord(null);
      if (b.overlord() === a) b.setOverlord(null);
      a.updateRelation(b, -200);
      b.updateRelation(a, -200);
      // The stronger side opens the war; the other's AI answers. (Two
      // attacks launched at each other at once would cancel out.)
      let from = a.troops() >= b.troops() ? a : b;
      if (from.type() === PlayerType.Human) from = from === a ? b : a;
      const to = from === a ? b : a;
      const troops = Math.floor(from.troops() * WAR_SHARE);
      if (
        from.type() !== PlayerType.Human &&
        from.sharesBorderWith(to) &&
        troops > 0
      ) {
        mg.addExecution(new AttackExecution(troops, from, to.id()));
      }
    } else {
      for (const x of [...a.outgoingAttacks(), ...b.outgoingAttacks()]) {
        const t = x.target();
        if (t === a || t === b) x.delete();
      }
      a.updateRelation(b, 200);
      b.updateRelation(a, 200);
      if (!a.isAlliedWith(b)) mg.createAlliance(a, b);
    }
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return ForceRelationExecutionSnapshot.write({
      active: this.active,
      player: w.player(this.player),
      aID: this.aID,
      bID: this.bID,
      mode: this.mode,
    });
  }

  restoreSnapshot(s: ForceRelationState, r: SnapshotReader): void {
    this.active = s.active;
    this.player = r.player(s.player);
    this.aID = s.aID;
    this.bID = s.bID;
    this.mode = s.mode;
  }
}

const EditCountryStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  targetID: z.string(),
  name: z.string(),
  color: z.string().nullable(),
});
type EditCountryState = z.infer<typeof EditCountryStateSchema>;

const PaintOwnerStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  tiles: zTiles(),
  ownerID: z.string().nullable(),
});
type PaintOwnerState = z.infer<typeof PaintOwnerStateSchema>;

const SpawnCountryStateSchema = z.object({
  active: z.boolean(),
  gameID: z.string(),
  player: zPlayerRef(),
  tile: zTile(),
  name: z.string(),
});
type SpawnCountryState = z.infer<typeof SpawnCountryStateSchema>;

const ForceRelationStateSchema = z.object({
  active: z.boolean(),
  player: zPlayerRef(),
  aID: z.string(),
  bID: z.string(),
  mode: z.enum(["war", "peace"]),
});
type ForceRelationState = z.infer<typeof ForceRelationStateSchema>;

export const EditCountryExecutionSnapshot = execSnapshotType({
  name: "EditCountry",
  version: 1,
  schema: EditCountryStateSchema,
  cls: () => EditCountryExecution,
});
export const PaintOwnerExecutionSnapshot = execSnapshotType({
  name: "PaintOwner",
  version: 1,
  schema: PaintOwnerStateSchema,
  cls: () => PaintOwnerExecution,
});
export const SpawnCountryExecutionSnapshot = execSnapshotType({
  name: "SpawnCountry",
  version: 1,
  schema: SpawnCountryStateSchema,
  cls: () => SpawnCountryExecution,
});
export const ForceRelationExecutionSnapshot = execSnapshotType({
  name: "ForceRelation",
  version: 1,
  schema: ForceRelationStateSchema,
  cls: () => ForceRelationExecution,
});
