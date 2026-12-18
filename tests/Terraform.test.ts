import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  PlayerType,
  TerrainType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  TerraformExecution,
  TerraformTerrain,
} from "@openfront/engine/execution/TerraformExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// The player reshapes the terrain mid-game: their own land, unowned land and
// water, never someone else's land. The map is 16x16, land on the left half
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

  test("never touches another player's land", async () => {
    await start(true);
    const t = game.ref(2, 12);
    terraform([t], "water");
    expect(game.isLand(t)).toBe(true);
    expect(game.owner(t)).toBe(nation);
  });

  test("does nothing when the game does not allow it", async () => {
    await start(false);
    const t = game.ref(2, 2);
    terraform([t], "water");
    expect(game.isLand(t)).toBe(true);
  });

  test("new land out of the sea is the player's", async () => {
    await start(true);
    const tiles = [game.ref(8, 2), game.ref(9, 2)];
    expect(tiles.every((t) => !game.isLand(t))).toBe(true);
    terraform(tiles, "plains");
    for (const t of tiles) {
      expect(game.isLand(t)).toBe(true);
      expect(game.owner(t)).toBe(human);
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

  test("leaves tiles with another player's units alone", async () => {
    await start(true);
    const sea = game.ref(12, 12);
    nation.buildUnit(UnitType.Warship, sea, { patrolTile: sea });
    terraform([sea, game.ref(12, 11)], "plains");
    expect(game.isLand(sea)).toBe(false);
    expect(game.isLand(game.ref(12, 11))).toBe(true);
    expect(nation.units(UnitType.Warship)).toHaveLength(1);
  });
});
