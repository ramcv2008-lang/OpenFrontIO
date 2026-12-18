import { Difficulty, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import { NationExecution } from "@openfront/engine/execution/NationExecution";
import { RetreatExecution } from "@openfront/engine/execution/RetreatExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// Nations stay open to trade with anyone they are not actively fighting,
// on every difficulty, however bad the relation is.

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

  test("embargoes while being attacked, and lifts it after the attack ends", () => {
    game.addExecution(new AttackExecution(50_000, human, nation.id()));
    game.executeNextTick();
    game.executeNextTick();
    expect(human.outgoingAttacks().length).toBeGreaterThan(0);
    handleEmbargoes();
    expect(nation.hasEmbargoAgainst(human)).toBe(true);

    for (const attack of human.outgoingAttacks())
      game.addExecution(new RetreatExecution(human, attack.id()));
    for (let i = 0; i < 30; i++) game.executeNextTick();
    expect(human.outgoingAttacks()).toHaveLength(0);
    handleEmbargoes();
    expect(nation.hasEmbargoAgainst(human)).toBe(false);
  });
});
