import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  AttackExecution,
  onFocusPath,
} from "@openfront/engine/execution/AttackExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// The player's chosen path of invasion: the attack still moves on its whole
// front but takes the corridor along the path first.

let game: Game;
let human: Player;
let nation: Player;

async function start() {
  game = await setup("big_plains", {}, [
    playerInfo("human", PlayerType.Human),
    playerInfo("nation", PlayerType.Nation),
  ]);
  human = game.player("human");
  nation = game.player("nation");
  for (let y = 0; y < game.height(); y++)
    for (let x = 0; x < game.width(); x++) {
      const t = game.ref(x, y);
      if (game.isLand(t)) (y < 5 ? human : nation).conquer(t);
    }
  human.addTroops(2_000_000);
  nation.addTroops(10_000);
  while (game.inSpawnPhase()) game.executeNextTick();
}

/** How deep the human has pushed in the columns x0..x1. */
function depth(x0: number, x1: number): number {
  let deepest = 0;
  for (let x = x0; x <= x1; x++)
    for (let y = 0; y < game.height(); y++)
      if (game.owner(game.ref(x, y)) === human) deepest = Math.max(deepest, y);
  return deepest;
}

describe("Attack focus path", () => {
  test("the corridor test", () => {
    const focus = { path: [10, 0, 10, 50], width: 6 };
    expect(onFocusPath(focus, 10, 20)).toBe(true);
    expect(onFocusPath(focus, 13, 20)).toBe(true);
    expect(onFocusPath(focus, 14, 20)).toBe(false);
    expect(onFocusPath(focus, 10, 54)).toBe(false);
  });

  test("an attack along a path pushes deepest along it", async () => {
    await start();
    const mid = Math.floor(game.width() / 4);
    game.addExecution(
      new AttackExecution(1_000_000, human, nation.id(), null, true, {
        path: [mid, 4, mid, game.height() - 1],
        width: 6,
      }),
    );
    for (let i = 0; i < 40; i++) game.executeNextTick();
    const along = depth(mid - 2, mid + 2);
    const far = game.width() - mid;
    const elsewhere = depth(far - 2, far + 2);
    expect(along).toBeGreaterThan(elsewhere + 5);
  });

  test("an attack without a path advances evenly", async () => {
    await start();
    const mid = Math.floor(game.width() / 4);
    game.addExecution(new AttackExecution(1_000_000, human, nation.id()));
    for (let i = 0; i < 40; i++) game.executeNextTick();
    const far = game.width() - mid;
    expect(
      Math.abs(depth(mid - 2, mid + 2) - depth(far - 2, far + 2)),
    ).toBeLessThan(5);
  });
});
