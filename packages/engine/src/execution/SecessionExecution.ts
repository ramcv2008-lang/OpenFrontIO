import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  PlayerID,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { GameID } from "@openfront/engine-api/Schemas";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import {
  zInt,
  zPlayerRef,
  zRandom,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { NationExecution } from "./NationExecution";
import { PlayerExecution } from "./PlayerExecution";

/** Fewest tiles a new country can start with. */
export const SECESSION_MIN_TILES = 20;

export type SecessionMode = "off" | "auto" | "player" | "both";

export function secessionMode(mg: Game): SecessionMode {
  return mg.config().gameConfig().secessionMode ?? "off";
}

function nameFor(mg: Game, parent: Player): string {
  const base = `Free ${parent.name()}`;
  const taken = new Set(mg.allPlayers().map((p) => p.name()));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!taken.has(name)) return name;
  }
}

/**
 * Turns `region` (tiles of `parent`) into a new nation. The new nation is
 * friendly to every human player and never expands on its own: it only
 * strikes back at whoever attacks it. Returns null when the region is too
 * small, or would take all of the parent's land.
 */
export function createBreakawayNation(
  mg: Game,
  gameID: GameID,
  parent: Player,
  region: TileRef[],
  seed: number,
): Player | null {
  const tiles = [...new Set(region)].filter(
    (t) => mg.isLand(t) && mg.owner(t) === parent,
  );
  const owned = parent.numTilesOwned();
  if (tiles.length < SECESSION_MIN_TILES || tiles.length >= owned) return null;

  const random = new PseudoRandom(seed);
  let id = random.nextID();
  while (mg.hasPlayer(id)) id = random.nextID();
  const info = new PlayerInfo(nameFor(mg, parent), PlayerType.Nation, null, id);
  const nation = mg.addNation(info, null);
  for (const tile of tiles) nation.conquer(tile);
  nation.setSpawnTile(tiles[0]);

  const troops = Math.floor((parent.troops() * tiles.length) / owned);
  parent.removeTroops(troops);
  nation.setTroops(troops);

  for (const p of mg.allPlayers()) {
    if (p.type() === PlayerType.Human && p !== nation) {
      nation.updateRelation(p, 100);
    }
  }
  if (parent.type() !== PlayerType.Human) {
    nation.updateRelation(parent, -50);
    parent.updateRelation(nation, -50);
  }

  mg.addExecution(new PlayerExecution(nation));
  const record = mg.nations().find((n) => n.playerInfo === info)!;
  mg.addExecution(new NationExecution(gameID, record, true));
  return nation;
}

/**
 * The player's choice: `tiles` of `parentID` (any nation, or the player's
 * own land) become a new country. Only when the game's secession mode lets
 * the player decide.
 */
export class SecessionExecution implements Execution {
  private active = true;

  constructor(
    private gameID: GameID,
    private player: Player,
    private parentID: PlayerID,
    private tiles: TileRef[],
  ) {}

  init(mg: Game, ticks: number): void {
    this.active = false;
    const mode = secessionMode(mg);
    if (mode !== "player" && mode !== "both") {
      console.warn("secede intent in a game that does not allow it");
      return;
    }
    if (!this.player.isAlive() || !mg.hasPlayer(this.parentID)) return;
    const parent = mg.player(this.parentID);
    if (!parent.isAlive() || parent.type() === PlayerType.Bot) return;
    createBreakawayNation(
      mg,
      this.gameID,
      parent,
      this.tiles,
      ticks * 7919 + parent.smallID(),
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
    return SecessionExecutionSnapshot.write({
      active: this.active,
      gameID: this.gameID,
      player: w.player(this.player),
      parentID: this.parentID,
      tiles: this.tiles,
    });
  }

  restoreSnapshot(s: SecessionState, r: SnapshotReader): void {
    this.active = s.active;
    this.gameID = s.gameID;
    this.player = r.player(s.player);
    this.parentID = s.parentID;
    this.tiles = s.tiles;
  }
}

const SecessionStateSchema = z.object({
  active: z.boolean(),
  gameID: z.string(),
  player: zPlayerRef(),
  parentID: z.string(),
  tiles: z.array(zInt()),
});
type SecessionState = z.infer<typeof SecessionStateSchema>;

export const SecessionExecutionSnapshot = execSnapshotType({
  name: "Secession",
  version: 1,
  schema: SecessionStateSchema,
  cls: () => SecessionExecution,
});

/** Ticks between automatic splits: 2 to 4 minutes. */
const AUTO_MIN_GAP = 1200;
const AUTO_MAX_GAP = 2400;

/**
 * Every few minutes, carves a small new country out of one of the largest
 * nations (never out of a human player).
 */
export class AutoSecessionExecution implements Execution {
  private mg: Game;
  private nextTick = -1;

  constructor(
    private gameID: GameID,
    private random: PseudoRandom,
  ) {}

  init(mg: Game): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (this.nextTick < 0) {
      this.nextTick = ticks + this.random.nextInt(AUTO_MIN_GAP, AUTO_MAX_GAP);
      return;
    }
    if (ticks < this.nextTick) return;
    this.nextTick = ticks + this.random.nextInt(AUTO_MIN_GAP, AUTO_MAX_GAP);
    this.splitLargeNation(ticks);
  }

  splitLargeNation(ticks: number): Player | null {
    const land = this.mg.numLandTiles();
    const threshold = Math.max(land * 0.06, SECESSION_MIN_TILES * 20);
    const large = this.mg
      .players()
      .filter(
        (p) =>
          p.isAlive() &&
          p.type() === PlayerType.Nation &&
          p.numTilesOwned() >= threshold,
      );
    if (large.length === 0) return null;

    // Larger nations are more likely to lose a piece.
    const total = large.reduce((s, p) => s + p.numTilesOwned(), 0);
    let pick = this.random.nextInt(0, total);
    let parent = large[0];
    for (const p of large) {
      pick -= p.numTilesOwned();
      if (pick < 0) {
        parent = p;
        break;
      }
    }

    const owned = parent.numTilesOwned();
    const size = Math.floor(owned * (this.random.nextInt(4, 9) / 100));
    const border = [...parent.borderTiles()];
    if (border.length === 0) return null;
    let region: TileRef[] = [];
    for (let i = 0; i < 4 && region.length < size; i++) {
      const tried = this.connectedRegion(
        parent,
        this.random.randElement(border),
        size,
      );
      if (tried.length > region.length) region = tried;
    }
    return createBreakawayNation(
      this.mg,
      this.gameID,
      parent,
      region,
      ticks * 7919 + parent.smallID(),
    );
  }

  private connectedRegion(
    owner: Player,
    start: TileRef,
    limit: number,
  ): TileRef[] {
    const region: TileRef[] = [start];
    const seen = new Set<TileRef>([start]);
    for (let i = 0; i < region.length && region.length < limit; i++) {
      this.mg.forEachNeighbor(region[i], (n) => {
        if (
          region.length < limit &&
          !seen.has(n) &&
          this.mg.owner(n) === owner
        ) {
          seen.add(n);
          region.push(n);
        }
      });
    }
    return region;
  }

  isActive(): boolean {
    return true;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return AutoSecessionExecutionSnapshot.write({
      gameID: this.gameID,
      random: w.random(this.random),
      nextTick: this.nextTick,
    });
  }

  restoreSnapshot(s: AutoSecessionState, r: SnapshotReader): void {
    this.gameID = s.gameID;
    this.random = r.random(s.random);
    this.nextTick = s.nextTick;
    this.mg = r.game;
  }
}

const AutoSecessionStateSchema = z.object({
  gameID: z.string(),
  random: zRandom(),
  nextTick: zInt(),
});
type AutoSecessionState = z.infer<typeof AutoSecessionStateSchema>;

export const AutoSecessionExecutionSnapshot = execSnapshotType({
  name: "AutoSecession",
  version: 1,
  schema: AutoSecessionStateSchema,
  cls: () => AutoSecessionExecution,
});
