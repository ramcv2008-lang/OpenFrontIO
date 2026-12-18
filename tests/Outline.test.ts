import {
  forEachTileInOutline,
  tileInOutline,
} from "@openfront/engine-lib/game/Outline";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";

describe("Outline", () => {
  test("a square holds the tiles inside it", () => {
    const square = [2, 2, 6, 2, 6, 6, 2, 6];
    expect(tileInOutline(square, 3, 3)).toBe(true);
    expect(tileInOutline(square, 2, 2)).toBe(true);
    expect(tileInOutline(square, 6, 3)).toBe(false);
    expect(tileInOutline(square, 0, 0)).toBe(false);
    const tiles: string[] = [];
    forEachTileInOutline(square, (x, y) => tiles.push(`${x},${y}`));
    expect(tiles).toHaveLength(16);
  });

  test("fewer than three points hold nothing", () => {
    expect(tileInOutline([1, 1, 5, 5], 3, 3)).toBe(false);
  });

  test("the row fill agrees with the per-tile test on random outlines", () => {
    const random = new PseudoRandom(42);
    for (let round = 0; round < 30; round++) {
      const outline: number[] = [];
      const points = random.nextInt(3, 40);
      for (let i = 0; i < points; i++) {
        outline.push(random.nextInt(0, 30), random.nextInt(0, 30));
      }
      const filled = new Set<string>();
      forEachTileInOutline(outline, (x, y) => filled.add(`${x},${y}`));
      for (let y = -1; y < 32; y++)
        for (let x = -1; x < 32; x++) {
          expect(filled.has(`${x},${y}`)).toBe(tileInOutline(outline, x, y));
        }
    }
  });
});
