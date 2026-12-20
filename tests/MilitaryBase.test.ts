import { PlayerType, UnitType } from "@openfront/engine-api/game/GameTypes";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import {
  BASE_CHECK_INTERVAL,
  MilitaryBaseExecution,
} from "@openfront/engine/execution/MilitaryBaseExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// Military bases hold a garrison taken from free troops. The garrison takes
// the losses of fighting near the base, and pushes back attacks in range.

let game: Game;
let human: Player;
let nation: Player;

async function start() {
  game = await setup("big_plains", { instantBuild: true }, [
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
  while (game.inSpawnPhase()) game.executeNextTick();
}

function buildBase(owner: Player, x: number, y: number): Unit {
  const base = owner.buildUnit(UnitType.MilitaryBase, game.ref(x, y), {}, true);
  game.addExecution(new MilitaryBaseExecution(base));
  return base;
}

function ticks(n: number) {
  for (let i = 0; i < n; i++) game.executeNextTick();
}

const capacity = () => game.config().militaryBaseCapacity(1);

describe("Military base", () => {
  test("fills from free troops up to its capacity", async () => {
    await start();
    nation.addTroops(1_000_000);
    const maxBefore = game.config().maxTroops(human);
    buildBase(human, 20, 2);
    expect(game.config().maxTroops(human)).toBe(maxBefore + capacity());
    const base = buildBase(nation, 20, 20);
    const before = nation.troops();
    ticks(200);
    expect(base.troops()).toBe(capacity());
    // The troops came out of the free pool, not out of nowhere.
    expect(nation.troops()).toBeLessThan(before + 200 * 2_000);
    expect(game.config().garrisonTroops(nation)).toBe(capacity());
  });

  test("garrison counts toward the troop cap", async () => {
    await start();
    const base = buildBase(nation, 20, 20);
    base.setTroops(capacity());
    const max = game.config().maxTroops(nation);
    nation.addTroops(max - capacity() - nation.troops());
    // Free plus garrison is at the cap, so nothing grows.
    expect(game.config().troopIncreaseRate(nation)).toBeLessThan(1);
  });

  test("takes the losses when its land is attacked", async () => {
    await start();
    const base = buildBase(nation, 20, 8);
    base.setTroops(capacity());
    nation.addTroops(50_000);
    human.addTroops(2_000_000);
    const freeBefore = nation.troops();
    game.addExecution(new AttackExecution(400_000, human, nation.id()));
    ticks(3);
    expect(base.troops()).toBeLessThan(capacity());
    // Near the base the free troops are spared while the garrison holds.
    expect(nation.troops()).toBeGreaterThanOrEqual(freeBefore - 1_000);
  });

  test("pushes back an attack that reaches its range", async () => {
    await start();
    const base = buildBase(nation, 20, 8);
    base.setTroops(capacity());
    nation.addTroops(50_000);
    human.addTroops(2_000_000);
    game.addExecution(new AttackExecution(300_000, human, nation.id()));
    ticks(2);
    const incoming = () =>
      nation.incomingAttacks().reduce((sum, a) => sum + a.troops(), 0);
    const attackBefore = incoming();
    const garrisonBefore = base.troops();
    ticks(BASE_CHECK_INTERVAL + 1);
    // Half the garrison marched out and cut into the incoming attack.
    expect(base.troops()).toBeLessThan(garrisonBefore * 0.6);
    expect(incoming()).toBeLessThan(attackBefore - capacity() * 0.3);
  });

  test("ignores attacks far from the base", async () => {
    await start();
    const base = buildBase(nation, 20, game.height() - 5);
    base.setTroops(capacity());
    nation.addTroops(50_000);
    human.addTroops(2_000_000);
    game.addExecution(new AttackExecution(300_000, human, nation.id()));
    ticks(BASE_CHECK_INTERVAL * 2 + 1);
    expect(nation.outgoingAttacks().length).toBe(0);
    expect(base.troops()).toBe(capacity());
  });

  test("returns its garrison when removed", async () => {
    await start();
    const base = buildBase(nation, 20, 20);
    base.setTroops(capacity());
    const before = nation.troops();
    ticks(1);
    base.delete(false);
    ticks(1);
    expect(nation.troops()).toBeGreaterThanOrEqual(before + capacity());
  });

  test("a captured base loses its garrison", async () => {
    await start();
    const base = buildBase(nation, 20, 20);
    base.setTroops(capacity());
    ticks(1);
    human.captureUnit(base);
    ticks(1);
    expect(base.owner()).toBe(human);
    expect(base.troops()).toBeLessThan(capacity() / 10);
  });
});

describe("Military base reserve", () => {
  test("leaves the owner a free army", async () => {
    await start();
    const max = game.config().maxTroops(nation);
    nation.addTroops(max * 0.35 - nation.troops());
    const base = buildBase(nation, 20, 20);
    ticks(300);
    expect(base.troops()).toBeLessThan(capacity());
    expect(nation.troops()).toBeGreaterThanOrEqual(
      game.config().maxTroops(nation) * 0.3 - 1,
    );
  });
});
