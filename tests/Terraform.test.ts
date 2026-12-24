import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  PlayerType,
  TerrainType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { ClearStructuresExecution } from "@openfront/engine/execution/ClearStructuresExecution";
import { CreativeBuildExecution } from "@openfront/engine/execution/CreativeBuildExecution";
import {
  TerraformExecution,
  TerraformTerrain,
} from "@openfront/engine/execution/TerraformExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// The player reshapes the terrain mid-game on any land or water, whoever
// owns it. New land out of the sea is unclaimed. The map is 16x16, land on the left half
// (x < 8) and ocean on the right.

let game: Game;
let human: Player;
let nation: Player;

async function start(terraforming: boolean) {
  game = await setup("half_land_half_ocean", { terraforming }, [
    playerInfo("human", PlayerType.Human),
    playerInfo("nation", PlayerType.Nation),
  ]);
  human = game.player("human");
  nation = game.player("nation");
  // Human owns rows 0-7 of the land, the nation rows 8-15.
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 8; x++)
      (y < 8 ? human : nation).conquer(game.ref(x, y));
  while (game.inSpawnPhase()) game.executeNextTick();
}

function terraform(tiles: TileRef[], terrain: TerraformTerrain) {
  game.addExecution(new TerraformExecution(human, tiles, terrain));
  game.executeNextTick();
}

describe("Terraform", () => {
  test("raises the player's own land into mountains", async () => {
    await start(true);
    const t = game.ref(2, 2);
    expect(game.terrainType(t)).toBe(TerrainType.Plains);
    terraform([t], "mountain");
    expect(game.terrainType(t)).toBe(TerrainType.Mountain);
    expect(game.owner(t)).toBe(human);
    terraform([t], "highland");
    expect(game.terrainType(t)).toBe(TerrainType.Highland);
  });

  test("reshapes another player's land too", async () => {
    await start(true);
    const hill = game.ref(2, 13);
    terraform([hill], "mountain");
    expect(game.terrainType(hill)).toBe(TerrainType.Mountain);
    expect(game.owner(hill)).toBe(nation);
    const t = game.ref(2, 12);
    nation.buildUnit(UnitType.City, t, {});
    terraform([t], "water");
    expect(game.isLand(t)).toBe(false);
    expect(game.hasOwner(t)).toBe(false);
    expect(nation.units(UnitType.City)).toHaveLength(0);
  });

  test("does nothing when the game does not allow it", async () => {
    await start(false);
    const t = game.ref(2, 2);
    terraform([t], "water");
    expect(game.isLand(t)).toBe(true);
  });

  test("new land out of the sea is unclaimed", async () => {
    await start(true);
    const tiles = [game.ref(8, 2), game.ref(9, 2)];
    expect(tiles.every((t) => !game.isLand(t))).toBe(true);
    terraform(tiles, "plains");
    for (const t of tiles) {
      expect(game.isLand(t)).toBe(true);
      expect(game.hasOwner(t)).toBe(false);
    }
    expect(game.isShore(game.ref(9, 2))).toBe(true);
  });

  test("land turned to water loses its owner and buildings", async () => {
    await start(true);
    const t = game.ref(3, 3);
    human.buildUnit(UnitType.City, t, {});
    expect(human.units(UnitType.City)).toHaveLength(1);
    terraform([t], "water");
    expect(game.isLand(t)).toBe(false);
    expect(game.hasOwner(t)).toBe(false);
    expect(human.units(UnitType.City)).toHaveLength(0);
    // The new lake's neighbours are now shore.
    expect(game.isShore(game.ref(2, 3))).toBe(true);
  });

  test("new land over a ship removes the ship", async () => {
    await start(true);
    const sea = game.ref(12, 12);
    nation.buildUnit(UnitType.Warship, sea, { patrolTile: sea });
    terraform([sea, game.ref(12, 11)], "plains");
    expect(game.isLand(sea)).toBe(true);
    expect(game.hasOwner(sea)).toBe(false);
    expect(nation.units(UnitType.Warship)).toHaveLength(0);
  });

  test("removes every building inside a drawn outline, and only those", async () => {
    await start(true);
    human.buildUnit(UnitType.City, game.ref(2, 2), {});
    nation.buildUnit(UnitType.DefensePost, game.ref(3, 10), {});
    human.buildUnit(UnitType.City, game.ref(6, 6), {});
    // A loop around x 1-4, y 1-12.
    const outline = [1, 1, 5, 1, 5, 13, 1, 13];
    game.addExecution(new ClearStructuresExecution(human, outline));
    game.executeNextTick();
    expect(human.units(UnitType.City).map((u) => u.tile())).toEqual([
      game.ref(6, 6),
    ]);
    expect(nation.units(UnitType.DefensePost)).toHaveLength(0);
  });

  test("removes nothing when the game does not allow it", async () => {
    await start(false);
    human.buildUnit(UnitType.City, game.ref(2, 2), {});
    game.addExecution(
      new ClearStructuresExecution(human, [0, 0, 8, 0, 8, 8, 0, 8]),
    );
    game.executeNextTick();
    expect(human.units(UnitType.City)).toHaveLength(1);
  });

  test("builds anywhere for free, owned by the country whose land it is", async () => {
    await start(true);
    const goldBefore = human.gold();
    game.addExecution(
      new CreativeBuildExecution(human, UnitType.City, game.ref(3, 12)),
    );
    game.executeNextTick();
    expect(nation.units(UnitType.City)).toHaveLength(1);
    expect(human.units(UnitType.City)).toHaveLength(0);
    expect(human.gold()).toBe(goldBefore);
    // Building there again raises the city's level.
    game.addExecution(
      new CreativeBuildExecution(human, UnitType.City, game.ref(3, 12)),
    );
    game.executeNextTick();
    expect(nation.units(UnitType.City)).toHaveLength(1);
    expect(nation.units(UnitType.City)[0].level()).toBe(2);
  });

  test("builds nothing on free land or the sea", async () => {
    await start(true);
    game.addExecution(
      new CreativeBuildExecution(human, UnitType.City, game.ref(12, 3)),
    );
    game.executeNextTick();
    expect(game.units(UnitType.City)).toHaveLength(0);
  });
});
