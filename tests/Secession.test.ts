import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Difficulty, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { AllianceRequestExecution } from "@openfront/engine/execution/alliance/AllianceRequestExecution";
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

async function start(
  secessionMode: "off" | "auto" | "player" | "both",
  difficulty?: Difficulty,
) {
  game = await setup(
    "plains",
    { secessionMode, ...(difficulty ? { difficulty } : {}) },
    [
      playerInfo("human", PlayerType.Human),
      playerInfo("nation", PlayerType.Nation),
    ],
  );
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

    const rebels = createBreakawayNation(game, "game", region, 1, {
      parent: nation,
    })!;

    expect(rebels).not.toBeNull();
    expect(rebels.type()).toBe(PlayerType.Nation);
    expect(rebels.name()).toBe(`Free ${nation.name()}`);
    expect(rebels.numTilesOwned()).toBe(region.length);
    expect(nation.numTilesOwned()).toBe(owned - region.length);
    expect(rebels.troops() + nation.troops()).toBeCloseTo(troops, -1);
  });

  test("it is friendly to the human and runs a restrained nation AI", async () => {
    await start("player");
    const rebels = createBreakawayNation(
      game,
      "game",
      corner(nation, 20, 20),
      1,
      { parent: nation },
    )!;
    expect(rebels.relation(human)).toBeGreaterThanOrEqual(2);
    const exec = game
      .executions()
      .find(
        (e): e is NationExecution =>
          e instanceof NationExecution && e.playerID() === rebels.id(),
      );
    expect(exec?.isRestrained()).toBe(true);
  });

  test("a tiny region does not break away; a whole nation can", async () => {
    await start("player");
    expect(
      createBreakawayNation(game, "game", corner(nation, 3, 3), 1, {
        parent: nation,
      }),
    ).toBeNull();
    const all: TileRef[] = [];
    game.map().forEachTile((t) => {
      if (game.owner(t) === nation) all.push(t);
    });
    const rebels = createBreakawayNation(game, "game", all, 1, {
      parent: nation,
    })!;
    expect(rebels.numTilesOwned()).toBe(all.length);
    expect(nation.numTilesOwned()).toBe(0);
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

  test("the player can name the new country", async () => {
    await start("player");
    const before = new Set(game.allPlayers());
    game.addExecution(
      new SecessionExecution(
        "game",
        human,
        nation.id(),
        corner(nation, 20, 20),
        "  New\u0007 Republic  ",
      ),
    );
    game.executeNextTick();
    expect(newcomer(before)?.name()).toBe("New Republic");
  });

  test("bound to one country, other countries' tiles are left out", async () => {
    await start("player");
    // A region straddling the border: rows of the human and of the nation.
    const region: TileRef[] = [];
    for (let y = 5; y < 15; y++)
      for (let x = 0; x < 20; x++) region.push(game.ref(x, y));
    const humanTiles = human.numTilesOwned();
    const rebels = createBreakawayNation(game, "game", region, 1, {
      parent: nation,
    })!;
    expect(human.numTilesOwned()).toBe(humanTiles);
    expect(rebels.numTilesOwned()).toBe(100);
  });

  test("across borders, it takes land and troops from every country", async () => {
    await start("player");
    const region: TileRef[] = [];
    for (let y = 5; y < 15; y++)
      for (let x = 0; x < 20; x++) region.push(game.ref(x, y));
    const humanTiles = human.numTilesOwned();
    const nationTiles = nation.numTilesOwned();
    const rebels = createBreakawayNation(game, "game", region, 1, {
      parent: null,
    })!;
    expect(rebels.numTilesOwned()).toBe(200);
    expect(human.numTilesOwned()).toBe(humanTiles - 100);
    expect(nation.numTilesOwned()).toBe(nationTiles - 100);
  });

  test("the human always keeps at least one tile", async () => {
    await start("player");
    const all: TileRef[] = [];
    game.map().forEachTile((t) => {
      if (game.owner(t) === human) all.push(t);
    });
    const rebels = createBreakawayNation(game, "game", all, 1, {
      parent: human,
    })!;
    expect(human.numTilesOwned()).toBe(1);
    expect(rebels.numTilesOwned()).toBe(all.length - 1);
  });

  test("a breakaway nation grows into free land, more slowly than others", async () => {
    await start("player");
    const region = corner(nation, 30, 30);
    for (let y = game.height() - 60; y < game.height(); y++)
      for (let x = 30; x < 90; x++) {
        const t = game.ref(x, y);
        if (game.owner(t) === nation) nation.relinquish(t);
      }
    const rebels = createBreakawayNation(game, "game", region, 1, {
      parent: nation,
    })!;
    rebels.addTroops(100_000);
    const size = rebels.numTilesOwned();
    for (let i = 0; i < 1500; i++) game.executeNextTick();
    expect(rebels.numTilesOwned()).toBeGreaterThan(size);
  });

  test("on Impossible, a new country accepts and always renews an alliance with the human", async () => {
    await start("player", Difficulty.Impossible);
    for (let i = 0; i < 200; i++) game.executeNextTick();
    const rebels = createBreakawayNation(
      game,
      "game",
      corner(nation, 20, 20),
      1,
      { parent: nation },
    )!;
    game.addExecution(new AllianceRequestExecution(human, rebels.id()));
    for (let i = 0; i < 100 && !rebels.isAlliedWith(human); i++) {
      game.executeNextTick();
    }
    expect(rebels.isAlliedWith(human)).toBe(true);
    const exec = game
      .executions()
      .find(
        (e): e is NationExecution =>
          e instanceof NationExecution && e.playerID() === rebels.id(),
      )!;
    const behavior = (
      exec as unknown as {
        allianceBehavior: { renewalChance(p: Player): number };
      }
    ).allianceBehavior;
    expect(behavior.renewalChance(human)).toBe(100);

    const betrayals = (n: number) => {
      const b = behavior as unknown as {
        maybeBetray(o: Player, j: null, f: Player[], e: Player[]): boolean;
      };
      let count = 0;
      for (let i = 0; i < n && rebels.isAlliedWith(human); i++) {
        if (b.maybeBetray(human, null, [human], [])) count++;
      }
      return count;
    };
    // About as strong as the human: never betrays.
    human.addTroops(rebels.troops() - human.troops());
    expect(betrayals(500)).toBe(0);
    // Far stronger: betrays now and then, not at once.
    human.removeTroops(human.troops() - 1);
    rebels.addTroops(100_000);
    expect(betrayals(2000)).toBe(1);
  });
});
