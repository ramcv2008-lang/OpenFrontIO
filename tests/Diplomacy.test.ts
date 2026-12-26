import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { MAX_PUPPETS } from "@openfront/engine-lib/Puppets";
import { AttackExecution } from "@openfront/engine/execution/AttackExecution";
import {
  EditCountryExecution,
  ForceRelationExecution,
  PaintOwnerExecution,
  SpawnCountryExecution,
} from "@openfront/engine/execution/CreativeCountryExecution";
import {
  MakePuppetExecution,
  PuppetExecution,
  ReleasePuppetExecution,
} from "@openfront/engine/execution/PuppetExecution";
import {
  ASK_COST_NO,
  ASK_COST_YES,
  RequestAidExecution,
} from "@openfront/engine/execution/RequestAidExecution";
import { Execution, Game, Player } from "@openfront/engine/game/Game";
import { playerInfo, setup } from "./util/Setup";

// Asking countries for help, puppet states, and creative mode's country
// tools. Four countries in bands across the map: a, the human, b, c.

let game: Game;
let human: Player;
let a: Player;
let b: Player;
let c: Player;

async function start(creative = true, bands = 4) {
  game = await setup("big_plains", { terraforming: creative }, [
    new PlayerInfo("human", PlayerType.Human, "client1", "human"),
    playerInfo("a", PlayerType.Nation),
    playerInfo("b", PlayerType.Nation),
    playerInfo("c", PlayerType.Nation),
  ]);
  human = game.player("human");
  a = game.player("a");
  b = game.player("b");
  c = game.player("c");
  const order = [a, human, b, c];
  for (let y = 0; y < game.height(); y++)
    for (let x = 0; x < game.width(); x++) {
      const t = game.ref(x, y);
      if (!game.isLand(t)) continue;
      // Leave the last rows free when there are fewer bands.
      const band = Math.floor((4 * y) / game.height());
      if (band < bands) order[band].conquer(t);
    }
  while (game.inSpawnPhase()) game.executeNextTick();
}

function run(e: Execution) {
  game.addExecution(e);
  game.executeNextTick();
}

describe("Asking for troops and gold", () => {
  test("a country that likes you gives troops, and likes you less", async () => {
    await start(false);
    a.setTroops(100_000);
    human.setTroops(10_000);
    // 9 in 10 say yes at full goodwill: ask until one does.
    for (let i = 0; i < 5 && human.troops() === 10_000; i++) {
      a.updateRelation(human, 200);
      run(new RequestAidExecution(human, a.id(), "troops"));
    }
    expect(a.opinionOf(human)).toBeLessThanOrEqual(100 - ASK_COST_YES + 1);
  });

  test("a country that dislikes you refuses", async () => {
    await start(false);
    a.setTroops(100_000);
    a.updateRelation(human, -60);
    const before = a.opinionOf(human);
    run(new RequestAidExecution(human, a.id(), "gold"));
    expect(a.troops()).toBe(100_000);
    expect(a.opinionOf(human)).toBeCloseTo(before - ASK_COST_NO, 0);
  });

  test("asking over and over soon gets a no", async () => {
    await start(false);
    a.addGold(1_000_000n);
    a.updateRelation(human, 100);
    let yeses = 0;
    for (let i = 0; i < 30; i++) {
      const gold = human.gold();
      run(new RequestAidExecution(human, a.id(), "gold"));
      if (human.gold() > gold) yeses++;
    }
    expect(yeses).toBeGreaterThan(0);
    expect(yeses).toBeLessThan(15);
    expect(a.opinionOf(human)).toBeLessThan(0);
  });
});

describe("Puppet states", () => {
  function weaken(p: Player) {
    human.setTroops(1_000_000);
    p.setTroops(10_000);
    // Give the human most of p's land so it is well under half the size.
    const tiles = [...p.tiles()];
    for (const t of tiles.slice(0, Math.floor(tiles.length * 0.8))) {
      human.conquer(t);
    }
  }

  test("a strong country refuses", async () => {
    await start(false);
    human.setTroops(10_000);
    a.setTroops(10_000);
    run(new MakePuppetExecution(human, a.id()));
    expect(a.overlord()).toBeNull();
  });

  test("a beaten neighbour becomes an allied puppet that pays tribute", async () => {
    await start(false);
    weaken(a);
    run(new MakePuppetExecution(human, a.id()));
    expect(a.overlord()).toBe(human);
    expect(a.isAlliedWith(human)).toBe(true);
    expect(a.loyalty()).toBe(60);
    a.addGold(100_000n);
    const gold = human.gold();
    for (let i = 0; i < 120; i++) game.executeNextTick();
    expect(human.gold()).toBeGreaterThan(gold);
  });

  test("loyalty drains and the puppet breaks free", async () => {
    await start(false);
    weaken(a);
    run(new MakePuppetExecution(human, a.id()));
    a.updateRelation(human, -100);
    a.setLoyalty(5);
    for (let i = 0; i < 250; i++) game.executeNextTick();
    expect(a.overlord()).toBeNull();
    expect(a.isAlliedWith(human)).toBe(false);
    expect(a.opinionOf(human)).toBe(-100);
    expect(game.executions().some((e) => e instanceof PuppetExecution)).toBe(
      false,
    );
  });

  test("gifts keep a puppet loyal", async () => {
    await start(false);
    weaken(a);
    run(new MakePuppetExecution(human, a.id()));
    for (let i = 0; i < 600; i++) {
      a.updateRelation(human, 100);
      game.executeNextTick();
    }
    expect(a.overlord()).toBe(human);
    expect(a.loyalty()).toBeGreaterThan(60);
  });

  test("a puppet joins its overlord's wars", async () => {
    await start(false);
    weaken(a);
    run(new MakePuppetExecution(human, a.id()));
    // Give the puppet a strip down the side of b's land, so they border.
    for (const t of [...b.tiles()]) if (game.x(t) < 10) a.conquer(t);
    a.setTroops(100_000);
    // New countries are safe from human attacks for a while at the start.
    while (game.isNationSpawnImmunityActive()) game.executeNextTick();
    b.setTroops(500_000);
    game.addExecution(new AttackExecution(600_000, human, b.id()));
    let joined = false;
    for (let i = 0; i < 60 && !joined; i++) {
      game.executeNextTick();
      joined = a.outgoingAttacks().some((x) => x.target() === b);
    }
    expect(joined).toBe(true);
  });

  test("a puppet can be set free and stays an ally", async () => {
    await start(false);
    weaken(a);
    run(new MakePuppetExecution(human, a.id()));
    run(new ReleasePuppetExecution(human, a.id()));
    expect(a.overlord()).toBeNull();
    expect(a.isAlliedWith(human)).toBe(true);
  });

  test(`nobody holds more than ${MAX_PUPPETS} puppets`, async () => {
    await start(false);
    for (const p of [a, b, c]) p.setOverlord(human);
    const extra = game.addNation(
      new PlayerInfo("extra", PlayerType.Nation, null, "extra"),
    );
    extra.conquer([...human.tiles()][0]);
    extra.setTroops(1);
    human.setTroops(1_000_000);
    run(new MakePuppetExecution(human, extra.id()));
    expect(extra.overlord()).toBeNull();
    c.setOverlord(null);
    run(new MakePuppetExecution(human, extra.id()));
    expect(extra.overlord()).toBe(human);
  });
});

describe("Creative country tools", () => {
  test("rename and recolour any country", async () => {
    await start();
    run(new EditCountryExecution(human, a.id(), "  Atlantis ", "#FF8800"));
    expect(a.name()).toBe("Atlantis");
    expect(a.color()).toBe("#ff8800");
    run(new EditCountryExecution(human, a.id(), "", null));
    expect(a.name()).toBe("Atlantis");
    expect(a.color()).toBeNull();
  });

  test("does nothing outside creative mode", async () => {
    await start(false);
    run(new EditCountryExecution(human, a.id(), "Atlantis", "#ff8800"));
    expect(a.name()).toBe("a");
  });

  test("paint land, with its buildings, from one country to another", async () => {
    await start();
    const tiles = [...a.tiles()].slice(0, 50);
    a.buildUnit(UnitType.City, tiles[0], {});
    run(new PaintOwnerExecution(human, tiles, b.id()));
    for (const t of tiles) expect(game.owner(t)).toBe(b);
    expect(b.units(UnitType.City)).toHaveLength(1);
    run(new PaintOwnerExecution(human, tiles, null));
    for (const t of tiles) expect(game.hasOwner(t)).toBe(false);
    expect(b.units(UnitType.City)).toHaveLength(0);
  });

  test("place a new country on free land", async () => {
    await start(true, 3);
    const spot = game.ref(Math.floor(game.width() / 2), game.height() - 8);
    expect(game.hasOwner(spot)).toBe(false);
    run(new SpawnCountryExecution("game", human, spot, "Newland"));
    const owner = game.owner(spot);
    expect(owner.isPlayer()).toBe(true);
    const nation = owner as Player;
    expect(nation.name()).toBe("Newland");
    expect(nation.numTilesOwned()).toBeGreaterThan(60);
    expect(nation.troops()).toBeGreaterThan(0);
  });

  test("make two countries fight, then make peace", async () => {
    await start();
    b.setTroops(100_000);
    c.setTroops(50_000);
    game.createAlliance(b, c);
    run(new ForceRelationExecution(human, b.id(), c.id(), "war"));
    expect(b.isAlliedWith(c)).toBe(false);
    expect(b.opinionOf(c)).toBe(-100);
    game.executeNextTick();
    expect(b.outgoingAttacks().some((x) => x.target() === c)).toBe(true);
    expect(c.opinionOf(b)).toBe(-100);
    run(new ForceRelationExecution(human, b.id(), c.id(), "peace"));
    expect(b.isAlliedWith(c)).toBe(true);
    expect(b.outgoingAttacks().some((x) => x.target() === c)).toBe(false);
  });
});
