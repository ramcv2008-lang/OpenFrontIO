import {
  GameType,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { NationExecution } from "@openfront/engine/execution/NationExecution";
import { SwitchCountryExecution } from "@openfront/engine/execution/SwitchCountryExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// Singleplayer: the human takes over another country. The one they leave is
// run by the computer; the first country they played turns defensive.

let game: Game;
let human: Player;
let nation: Player;
let other: Player;

async function start(gameType = GameType.Singleplayer) {
  game = await setup("big_plains", { gameType }, [
    new PlayerInfo("human", PlayerType.Human, "client1", "human"),
    playerInfo("nation", PlayerType.Nation),
    playerInfo("other", PlayerType.Nation),
  ]);
  human = game.player("human");
  nation = game.player("nation");
  other = game.player("other");
  // Three bands: nation on top, human in the middle, other below.
  for (let y = 0; y < game.height(); y++)
    for (let x = 0; x < game.width(); x++) {
      const t = game.ref(x, y);
      if (!game.isLand(t)) continue;
      const band = Math.floor((3 * y) / game.height());
      [nation, human, other][band].conquer(t);
    }
  for (const p of [human, nation, other]) p.addTroops(50_000);
  while (game.inSpawnPhase()) game.executeNextTick();
}

function switchTo(from: Player, to: Player) {
  game.addExecution(new SwitchCountryExecution(from, to.id(), "game"));
  game.executeNextTick();
}

function nationExec(p: Player): NationExecution | undefined {
  return game
    .executions()
    .find(
      (e): e is NationExecution =>
        e instanceof NationExecution && e.playerID() === p.id(),
    );
}

describe("Switch country", () => {
  test("the human takes over another country", async () => {
    await start();
    switchTo(human, nation);
    expect(game.playerByClientID("client1")).toBe(nation);
    expect(nation.type()).toBe(PlayerType.Human);
    expect(human.type()).toBe(PlayerType.Nation);
    expect(human.clientID()).toBeNull();
    expect(nationExec(human)?.isDefensive()).toBe(true);
    expect(nationExec(nation)).toBeUndefined();
    expect(game.homePlayerID()).toBe("human");
  });

  test("only the first country turns defensive", async () => {
    await start();
    switchTo(human, nation);
    switchTo(nation, other);
    expect(game.playerByClientID("client1")).toBe(other);
    expect(nationExec(nation)?.isDefensive()).toBe(false);
    expect(nationExec(human)?.isDefensive()).toBe(true);
    // Back home, then away again: home is still the first country.
    switchTo(other, human);
    expect(human.type()).toBe(PlayerType.Human);
    expect(nationExec(human)).toBeUndefined();
    switchTo(human, nation);
    expect(nationExec(human)?.isDefensive()).toBe(true);
    expect(nationExec(other)?.isDefensive()).toBe(false);
  });

  test("the defensive home country starts no wars", async () => {
    await start();
    switchTo(human, nation);
    human.addTroops(2_000_000);
    let attacked = false;
    for (let i = 0; i < 1500; i++) {
      game.executeNextTick();
      if (human.outgoingAttacks().some((a) => a.target().isPlayer())) {
        attacked = true;
      }
    }
    expect(attacked).toBe(false);
  });

  test("does nothing outside singleplayer", async () => {
    await start(GameType.Public);
    switchTo(human, nation);
    expect(game.playerByClientID("client1")).toBe(human);
    expect(nation.type()).toBe(PlayerType.Nation);
  });
});
