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

/** Longest name a player can give a new country. */
export const SECESSION_MAX_NAME = 32;

function uniqueName(mg: Game, base: string): string {
  const taken = new Set(mg.allPlayers().map((p) => p.name()));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!taken.has(name)) return name;
  }
}

/** A player-given name, trimmed and stripped of control characters. */
export function cleanCountryName(name: string | undefined): string {
  let out = "";
  for (const ch of name ?? "") {
    const code = ch.codePointAt(0)!;
    // Control characters go; any whitespace becomes a plain space.
    if (code < 0x20 || code === 0x7f) continue;
    out += /\s/.test(ch) ? " " : ch;
  }
  return out.replace(/ +/g, " ").trim().slice(0, SECESSION_MAX_NAME);
}

export interface BreakawayOptions {
  /** Only tiles of this player may break away; null takes any country's. */
  parent: Player | null;
  /** The new country's name; "Free <largest parent>" when empty. */
  name?: string;
  /** Also take land nobody owns (creative mode's "place a country"). */
  includeFree?: boolean;
  /** Troops the new country gets on top of those its land brings. */
  extraTroops?: number;
}

/**
 * Turns `region` into a new nation. With a parent, only that player's tiles
 * count; without one, the tiles of every country under the region do
 * (never free land). Each country gives up troops in proportion to the
 * land it loses. A human never loses all of their land this way.
 *
 * The new nation is friendly to every human player. It runs a restrained
 * nation AI: it builds, grows and fights like other nations, only less
 * often, and never nukes.
 *
 * Returns null when fewer than SECESSION_MIN_TILES tiles qualify.
 */
export function createBreakawayNation(
  mg: Game,
  gameID: GameID,
  region: TileRef[],
  seed: number,
  options: BreakawayOptions,
): Player | null {
  const byOwner = new Map<Player, TileRef[]>();
  const free: TileRef[] = [];
  for (const t of new Set(region)) {
    if (!mg.isLand(t)) continue;
    const o = mg.owner(t);
    if (!o.isPlayer()) {
      if (options.includeFree && !mg.isImpassable(t)) free.push(t);
      continue;
    }
    const owner = o as Player;
    if (options.parent !== null && owner !== options.parent) continue;
    if (!owner.isAlive()) continue;
    let list = byOwner.get(owner);
    if (list === undefined) byOwner.set(owner, (list = []));
    list.push(t);
  }
  // A human always keeps at least one tile, so the game never ends this way.
  for (const [owner, list] of byOwner) {
    if (
      owner.type() === PlayerType.Human &&
      list.length >= owner.numTilesOwned()
    ) {
      list.length = Math.max(0, owner.numTilesOwned() - 1);
      if (list.length === 0) byOwner.delete(owner);
    }
  }
  let total = free.length;
  for (const list of byOwner.values()) total += list.length;
  if (total < SECESSION_MIN_TILES) return null;

  let biggest: Player | null = null;
  for (const [owner, list] of byOwner) {
    if (biggest === null || list.length > byOwner.get(biggest)!.length) {
      biggest = owner;
    }
  }
  const given = cleanCountryName(options.name);
  const fallback = biggest !== null ? `Free ${biggest.name()}` : "New Country";
  const name = uniqueName(mg, given !== "" ? given : fallback);

  const random = new PseudoRandom(seed);
  let id = random.nextID();
  while (mg.hasPlayer(id)) id = random.nextID();
  const info = new PlayerInfo(name, PlayerType.Nation, null, id);
  const nation = mg.addNation(info, null);

  let troops = 0;
  let spawn: TileRef | null = null;
  for (const [owner, list] of byOwner) {
    const share = Math.floor(
      (owner.troops() * list.length) / Math.max(1, owner.numTilesOwned()),
    );
    owner.removeTroops(share);
    troops += share;
    for (const tile of list) nation.conquer(tile);
    spawn ??= list[0];
  }
  for (const tile of free) nation.conquer(tile);
  spawn ??= free[0];
  nation.setSpawnTile(spawn!);
  nation.setTroops(troops + (options.extraTroops ?? 0));

  for (const p of mg.allPlayers()) {
    if (p.type() === PlayerType.Human && p !== nation) {
      nation.updateRelation(p, 100);
    }
  }
  for (const owner of byOwner.keys()) {
    if (owner.type() !== PlayerType.Human && owner.isAlive()) {
      nation.updateRelation(owner, -50);
      owner.updateRelation(nation, -50);
    }
  }

  mg.addExecution(new PlayerExecution(nation));
  const record = mg.nations().find((n) => n.playerInfo === info)!;
  mg.addExecution(new NationExecution(gameID, record, true));
  return nation;
}

/**
 * The player's choice: tiles become a new country. With `acrossBorders`
 * they may belong to any countries; otherwise only `parentID`'s count.
 * Only when the game's secession mode lets the player decide.
 */
export class SecessionExecution implements Execution {
  private active = true;

  constructor(
    private gameID: GameID,
    private player: Player,
    private parentID: PlayerID,
    private tiles: TileRef[],
    private name = "",
    private acrossBorders = false,
  ) {}

  init(mg: Game, ticks: number): void {
    this.active = false;
    const mode = secessionMode(mg);
    const creative = mg.config().gameConfig().terraforming === true;
    if (mode !== "player" && mode !== "both" && !creative) {
      console.warn("secede intent in a game that does not allow it");
      return;
    }
    if (!this.player.isAlive()) return;
    let parent: Player | null = null;
    if (!this.acrossBorders) {
      if (!mg.hasPlayer(this.parentID)) return;
      parent = mg.player(this.parentID);
      if (!parent.isAlive()) return;
    }
    createBreakawayNation(
      mg,
      this.gameID,
      this.tiles,
      ticks * 7919 + this.player.smallID(),
      { parent, name: this.name },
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
      name: this.name,
      acrossBorders: this.acrossBorders,
    });
  }

  restoreSnapshot(s: SecessionState, r: SnapshotReader): void {
    this.active = s.active;
    this.gameID = s.gameID;
    this.player = r.player(s.player);
    this.parentID = s.parentID;
    this.tiles = s.tiles;
    this.name = s.name ?? "";
    this.acrossBorders = s.acrossBorders ?? false;
  }
}

const SecessionStateSchema = z.object({
  active: z.boolean(),
  gameID: z.string(),
  player: zPlayerRef(),
  parentID: z.string(),
  tiles: z.array(zInt()),
  name: z.string().optional(),
  acrossBorders: z.boolean().optional(),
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
      region,
      ticks * 7919 + parent.smallID(),
      { parent },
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
