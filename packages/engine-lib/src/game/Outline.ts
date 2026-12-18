/**
 * A closed outline drawn on the map, as a flat list of tile coordinates
 * `[x0, y0, x1, y1, ...]`; the last point joins back to the first.
 */

/**
 * Whether the centre of tile (x, y) lies inside the outline (even-odd
 * rule). Integer math only, so every client agrees.
 */
export function tileInOutline(
  outline: readonly number[],
  x: number,
  y: number,
): boolean {
  const n = outline.length >> 1;
  if (n < 3) return false;
  // Doubled coordinates put the tile centre on integers: (2x+1, 2y+1).
  const px = 2 * x + 1;
  const py = 2 * y + 1;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = 2 * outline[2 * i];
    const yi = 2 * outline[2 * i + 1];
    const xj = 2 * outline[2 * j];
    const yj = 2 * outline[2 * j + 1];
    // Vertices are on even coordinates and the centre on odd ones, so the
    // ray never passes through a vertex.
    if (yi > py === yj > py) continue;
    // Is the edge's crossing of the ray to the right of the centre?
    // xi + (py - yi) * (xj - xi) / (yj - yi) > px, without dividing.
    const lhs = (xi - px) * (yj - yi) + (py - yi) * (xj - xi);
    if (yj > yi ? lhs > 0 : lhs < 0) inside = !inside;
  }
  return inside;
}

/** The bounding box of the outline: [minX, minY, maxX, maxY]. */
export function outlineBounds(
  outline: readonly number[],
): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < outline.length; i += 2) {
    minX = Math.min(minX, outline[i]);
    maxX = Math.max(maxX, outline[i]);
    minY = Math.min(minY, outline[i + 1]);
    maxY = Math.max(maxY, outline[i + 1]);
  }
  return [minX, minY, maxX, maxY];
}

/**
 * Calls `visit` for every tile whose centre lies inside the outline, the
 * same tiles tileInOutline() accepts, a row at a time: fast enough for a
 * long outline around a large area.
 */
export function forEachTileInOutline(
  outline: readonly number[],
  visit: (x: number, y: number) => void,
): void {
  const n = outline.length >> 1;
  if (n < 3) return;
  const [, minY, , maxY] = outlineBounds(outline);
  const crossings: number[] = [];
  for (let y = minY; y < maxY; y++) {
    const py = 2 * y + 1;
    crossings.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = 2 * outline[2 * i];
      const yi = 2 * outline[2 * i + 1];
      const xj = 2 * outline[2 * j];
      const yj = 2 * outline[2 * j + 1];
      if (yi > py === yj > py) continue;
      crossings.push(xi + ((py - yi) * (xj - xi)) / (yj - yi));
    }
    crossings.sort((a, b) => a - b);
    // Inside where an odd number of crossings lie strictly to the right:
    // from crossings[k] (included) to crossings[k + 1] (excluded).
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.ceil((crossings[k] - 1) / 2);
      const to = Math.ceil((crossings[k + 1] - 1) / 2) - 1;
      for (let x = from; x <= to; x++) visit(x, y);
    }
  }
}
