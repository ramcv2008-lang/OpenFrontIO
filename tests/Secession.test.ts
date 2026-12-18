import { TileRef } from "@openfront/engine-api/game/GameMap";
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationExecution } from "@openfront/engine/execution/NationExecution";
import {
  AutoSecessionExecution,
  createBreakawayNation,
  SecessionExecution,
} from "@openfront/engine/execution/SecessionExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// New countries that break away mid-game: by the player's choice or
// automatically out of the largest nations. They are friendly to humans and
// never expand on their own.

let game: Game;
let human: Player;
let nation: Player;

function conquerRows(player: Player, y0: number, rows: number) {
  for (let y = y0; y < y0 + rows; y++)
    for (let x = 0; x < game.width(); x++) {
      const t = game.ref(x, y);
      if (game.isLand(t)) player.conquer(t);
    }
}

// A block of `nation`'s tiles in its far corner.
function corner(owner: Player, w: number, h: number): TileRef[] {
  const out: TileRef[] = [];
  for (let y = game.height() - h; y < game.height(); y++)
    for (let x = 0; x < w; x++) {
      const t = game.ref(x, y);
      if (game.owner(t) === owner) out.push(t);
    }
  return out;
}

function newcomer(before: Set<Player>): Player | undefined {
  return game.allPlayers().find((p) => !before.has(p));
}

async function start(secessionMode: "off" | "auto" | "player" | "both") {
  game = await setup("plains", { secessionMode }, [
    playerInfo("human", PlayerType.Human),
    playerInfo("nation", PlayerType.Nation),
  ]);
  human = game.player("human");
  nation = game.player("nation");
  conquerRows(human, 0, 10);
  conquerRows(nation, 10, game.height() - 10);
  human.addTroops(50_000);
  nation.addTroops(200_000);
  while (game.inSpawnPhase()) game.executeNextTick();
}

describe("Secession", () => {
  test("a breakaway nation takes the region and a share of troops", async () => {
    await start("player");
    const region = corner(nation, 20, 20);
    const owned = nation.numTilesOwned();
    const troops = nation.troops();

    const rebels = createBreakawayNation(game, "game", nation, region, 1)!;

    expect(rebels).not.toBeNull();
    expect(rebels.type()).toBe(PlayerType.Nation);
    expect(rebels.name()).toBe(`Free ${nation.name()}`);
    expect(rebels.numTilesOwned()).toBe(region.length);
    expect(nation.numTilesOwned()).toBe(owned - region.length);
    expect(rebels.troops() + nation.troops()).toBeCloseTo(troops, -1);
  });

  test("it is friendly to the human and runs a passive nation AI", async () => {
    await start("player");
    const rebels = createBreakawayNation(
      game,
      "game",
      nation,
      corner(nation, 20, 20),
      1,
    )!;
    expect(rebels.relation(human)).toBeGreaterThanOrEqual(2);
    const exec = game
      .executions()
      .find(
        (e): e is NationExecution =>
          e instanceof NationExecution && e.playerID() === rebels.id(),
      );
    expect(exec?.isPassive()).toBe(true);
  });

  test("never takes all of the parent's land, nor a tiny region", async () => {
    await start("player");
    expect(
      createBreakawayNation(game, "game", nation, corner(nation, 3, 3), 1),
    ).toBeNull();
    const all: TileRef[] = [];
    game.map().forEachTile((t) => {
      if (game.owner(t) === nation) all.push(t);
    });
    expect(createBreakawayNation(game, "game", nation, all, 1)).toBeNull();
  });

  test("the player can split off part of a nation, or their own land", async () => {
    await start("player");
    const before = new Set(game.allPlayers());
    game.addExecution(
      new SecessionExecution(
        "game",
        human,
        nation.id(),
        corner(nation, 20, 20),
      ),
    );
    game.executeNextTick();
    const fromNation = newcomer(before);
    expect(fromNation?.isAlive()).toBe(true);

    const mine: TileRef[] = [];
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 20; x++) mine.push(game.ref(x, y));
    const before2 = new Set(game.allPlayers());
    game.addExecution(new SecessionExecution("game", human, human.id(), mine));
    game.executeNextTick();
    const fromMe = newcomer(before2);
    expect(fromMe?.name()).toBe(`Free ${human.name()}`);
    expect(fromMe?.relation(human)).toBeGreaterThanOrEqual(2);
  });

  test("the player cannot split countries when the mode does not allow it", async () => {
    for (const mode of ["off", "auto"] as const) {
      await start(mode);
      const before = new Set(game.allPlayers());
      game.addExecution(
        new SecessionExecution(
          "game",
          human,
          nation.id(),
          corner(nation, 20, 20),
        ),
      );
      game.executeNextTick();
      expect(newcomer(before)).toBeUndefined();
    }
  });

  test("automatic mode splits a large nation, never a human", async () => {
    await start("auto");
    const exec = new AutoSecessionExecution("game", new PseudoRandom(3));
    exec.init(game);
    const humanTiles = human.numTilesOwned();
    const rebels = exec.splitLargeNation(game.ticks());
    expect(rebels).not.toBeNull();
    expect(rebels!.name()).toBe(`Free ${nation.name()}`);
    expect(human.numTilesOwned()).toBe(humanTiles);
    const share =
      rebels!.numTilesOwned() /
      (nation.numTilesOwned() + rebels!.numTilesOwned());
    expect(share).toBeGreaterThan(0.03);
    expect(share).toBeLessThan(0.1);
  });

  test("a breakaway nation does not expand, but strikes back when attacked", async () => {
    await start("player");
    // Leave free land next to the region so it could expand if it wanted to.
    const region = corner(nation, 30, 30);
    for (let y = game.height() - 40; y < game.height(); y++)
      for (let x = 30; x < 40; x++) {
        const t = game.ref(x, y);
        if (game.owner(t) === nation) nation.relinquish(t);
      }
    const rebels = createBreakawayNation(game, "game", nation, region, 1)!;
    rebels.addTroops(100_000);
    const size = rebels.numTilesOwned();
    for (let i = 0; i < 600; i++) game.executeNextTick();
    expect(rebels.numTilesOwned()).toBeLessThanOrEqual(size);
    expect(
      rebels.outgoingAttacks().filter((a) => a.target() === human),
    ).toHaveLength(0);

    nation.addTroops(500_000);
    game.addExecution(new AttackExecution(20_000, nation, rebels.id()));
    let struckBack = false;
    for (let i = 0; i < 300 && !struckBack; i++) {
      game.executeNextTick();
      struckBack = rebels.outgoingAttacks().some((a) => a.target() === nation);
    }
    expect(struckBack).toBe(true);
  });
});
