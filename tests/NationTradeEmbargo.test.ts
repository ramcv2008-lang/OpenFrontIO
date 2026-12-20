import { Difficulty, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationExecution } from "@openfront/engine/execution/NationExecution";
import { RetreatExecution } from "@openfront/engine/execution/RetreatExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// Nations always trade with humans, on every difficulty, however bad the
// relation is. Between nations, trade stops only while they fight.

let game: Game;
let human: Player;
let nation: Player;

function conquerRows(player: Player, y0: number) {
  for (let y = y0; y < y0 + 5; y++)
    for (let x = 0; x < game.width(); x++) player.conquer(game.ref(x, y));
}

function handleEmbargoes() {
  const exec = Object.create(NationExecution.prototype) as NationExecution;
  Object.assign(exec, { mg: game, player: nation });
  (
    exec as unknown as { handleEmbargoesToHostileNations(): void }
  ).handleEmbargoesToHostileNations();
}

describe("Nation trade embargoes", () => {
  beforeEach(async () => {
    game = await setup("plains", { difficulty: Difficulty.Impossible }, [
      playerInfo("human", PlayerType.Human),
      playerInfo("nation", PlayerType.Nation),
    ]);
    human = game.player("human");
    nation = game.player("nation");
    conquerRows(human, 0);
    conquerRows(nation, 5);
    for (const p of [human, nation]) p.addTroops(100_000);
    while (game.inSpawnPhase()) game.executeNextTick();
  });

  test("does not embargo a hostile player it is not fighting", () => {
    nation.updateRelation(human, -200);
    handleEmbargoes();
    expect(nation.hasEmbargoAgainst(human)).toBe(false);
  });

  test("lifts an old embargo once nobody is fighting", () => {
    nation.addEmbargo(human, false);
    handleEmbargoes();
    expect(nation.hasEmbargoAgainst(human)).toBe(false);
  });

  test("keeps trading with a human through a war, both ways", () => {
    game.addExecution(new AttackExecution(50_000, nation, human.id()));
    game.executeNextTick();
    game.executeNextTick();
    expect(nation.outgoingAttacks().length).toBeGreaterThan(0);
    game.addExecution(new AttackExecution(20_000, human, nation.id()));
    game.executeNextTick();
    game.executeNextTick();
    handleEmbargoes();
    expect(nation.hasEmbargoAgainst(human)).toBe(false);
    // Being attacked by a nation no longer blocks the human's own trade.
    expect(human.hasEmbargoAgainst(nation)).toBe(false);
    expect(human.canTrade(nation)).toBe(true);
  });

  test("still embargoes another nation while fighting it", async () => {
    game = await setup("plains", { difficulty: Difficulty.Impossible }, [
      playerInfo("a", PlayerType.Nation),
      playerInfo("b", PlayerType.Nation),
    ]);
    const a = game.player("a");
    nation = game.player("b");
    conquerRows(a, 0);
    conquerRows(nation, 5);
    for (const p of [a, nation]) p.addTroops(100_000);
    while (game.inSpawnPhase()) game.executeNextTick();
    game.addExecution(new AttackExecution(50_000, a, nation.id()));
    game.executeNextTick();
    game.executeNextTick();
    handleEmbargoes();
    expect(nation.hasEmbargoAgainst(a)).toBe(true);

    for (const attack of a.outgoingAttacks())
      game.addExecution(new RetreatExecution(a, attack.id()));
    for (let i = 0; i < 30; i++) game.executeNextTick();
    handleEmbargoes();
    expect(nation.hasEmbargoAgainst(a)).toBe(false);
  });
});
