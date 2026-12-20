import { Cell } from "@openfront/engine-api/game/GameTypes";
import { EventBus } from "@openfront/shared/EventBus";
import { DragEvent, ZoomEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { PauseGameIntentEvent } from "../Transport";
import { translateText } from "../Utils";

/** What a map tool does with the pointer on the overlay. */
export interface MapEditHandlers {
  /** A left press at screen (x, y). */
  down(x: number, y: number): void;
  /** The pointer moved with the left button held. */
  drag(x: number, y: number): void;
  /** The left button was let go. */
  up(): void;
  /** Draws the tool's marks; the context is in CSS pixels. */
  draw(ctx: CanvasRenderingContext2D): void;
}

/** The longest outline, in points. */
export const MAX_OUTLINE_POINTS = 20_000;

/**
 * The screen-space layer the map tools (new country, terraform, remove
 * buildings) draw on. A left drag goes to the tool; the wheel zooms and a
 * right or middle drag moves the map. While a tool is open the game is
 * paused, and it resumes when the tool closes, unless the player had paused
 * it before.
 */
export class MapEditOverlay {
  private canvas: HTMLCanvasElement | null = null;
  private frame = 0;
  private dragging = false;
  private panning: { x: number; y: number } | null = null;
  hover: { x: number; y: number } | null = null;

  // Whether the player paused the game themselves, from the pause button or
  // the settings menu.
  private playerPaused = false;
  private ownPause = false;
  private emitting = false;

  constructor(
    private eventBus: EventBus,
    private transformHandler: TransformHandler,
    private handlers: MapEditHandlers,
  ) {
    eventBus.on(PauseGameIntentEvent, (e) => {
      if (!this.emitting) this.playerPaused = e.paused;
    });
  }

  isOpen(): boolean {
    return this.canvas !== null;
  }

  open() {
    if (this.canvas !== null) return;
    const canvas = document.createElement("canvas");
    canvas.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;z-index:40;cursor:crosshair;touch-action:none";
    canvas.addEventListener("pointerdown", (ev) => {
      canvas.setPointerCapture(ev.pointerId);
      if (ev.button === 0) {
        this.dragging = true;
        this.handlers.down(ev.clientX, ev.clientY);
      } else if (ev.button === 1 || ev.button === 2) {
        ev.preventDefault();
        this.panning = { x: ev.clientX, y: ev.clientY };
        canvas.style.cursor = "grabbing";
      }
    });
    canvas.addEventListener("pointermove", (ev) => {
      this.hover = { x: ev.clientX, y: ev.clientY };
      if (this.panning) {
        this.eventBus.emit(
          new DragEvent(
            ev.clientX - this.panning.x,
            ev.clientY - this.panning.y,
          ),
        );
        this.panning = { x: ev.clientX, y: ev.clientY };
      } else if (this.dragging) {
        this.handlers.drag(ev.clientX, ev.clientY);
      }
    });
    const stop = () => {
      if (this.dragging) {
        this.dragging = false;
        this.handlers.up();
      }
      this.panning = null;
      canvas.style.cursor = "crosshair";
    };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
    canvas.addEventListener("pointerleave", () => (this.hover = null));
    canvas.addEventListener("contextmenu", (ev) => ev.preventDefault());
    canvas.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        this.eventBus.emit(new ZoomEvent(ev.clientX, ev.clientY, ev.deltaY));
      },
      { passive: false },
    );
    document.body.appendChild(canvas);
    this.canvas = canvas;
    this.pause();
    this.loop();
  }

  close() {
    cancelAnimationFrame(this.frame);
    if (this.canvas === null) return;
    this.canvas.remove();
    this.canvas = null;
    this.dragging = false;
    this.panning = null;
    this.hover = null;
    this.resume();
  }

  /** Lets the pointer through to the map ("Move map"). */
  setPassThrough(on: boolean) {
    if (this.canvas) this.canvas.style.pointerEvents = on ? "none" : "auto";
  }

  isPanning(): boolean {
    return this.panning !== null;
  }

  /** The screen position of a tile's top-left corner. */
  toScreen(x: number, y: number): { x: number; y: number } {
    return this.transformHandler.worldToScreenCoordinates(new Cell(x, y));
  }

  toWorld(screenX: number, screenY: number): Cell {
    return this.transformHandler.screenToWorldCoordinates(screenX, screenY);
  }

  scale(): number {
    return this.transformHandler.scale;
  }

  private pause() {
    if (this.playerPaused || this.ownPause) return;
    this.ownPause = true;
    this.emitting = true;
    this.eventBus.emit(new PauseGameIntentEvent(true));
    this.emitting = false;
  }

  private resume() {
    if (!this.ownPause) return;
    this.ownPause = false;
    this.emitting = true;
    this.eventBus.emit(new PauseGameIntentEvent(false));
    this.emitting = false;
  }

  private loop() {
    this.frame = requestAnimationFrame(() => {
      this.draw();
      if (this.canvas) this.loop();
    });
  }

  private draw() {
    const c = this.canvas;
    if (c === null) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== innerWidth * dpr || c.height !== innerHeight * dpr) {
      c.width = innerWidth * dpr;
      c.height = innerHeight * dpr;
    }
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    this.handlers.draw(ctx);
  }

  /** Fills the tiles in `tiles` that are on screen. */
  fillTiles(
    ctx: CanvasRenderingContext2D,
    tiles: Iterable<{ x: number; y: number }>,
  ) {
    const s = this.scale();
    for (const t of tiles) {
      const p = this.toScreen(t.x, t.y);
      if (p.x < -s || p.y < -s || p.x > innerWidth || p.y > innerHeight) {
        continue;
      }
      ctx.fillRect(p.x, p.y, Math.ceil(s), Math.ceil(s));
    }
  }

  /** Draws an outline given as flat tile coordinates [x0, y0, ...]. */
  strokeOutline(
    ctx: CanvasRenderingContext2D,
    outline: readonly number[],
    closed: boolean,
  ) {
    if (outline.length < 4) return;
    ctx.beginPath();
    for (let i = 0; i + 1 < outline.length; i += 2) {
      const p = this.toScreen(outline[i] + 0.5, outline[i + 1] + 0.5);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    if (closed) ctx.closePath();
    ctx.stroke();
  }

  /** The brush circle under the pointer, `diameter` tiles across. */
  strokeBrush(ctx: CanvasRenderingContext2D, diameter: number, color: string) {
    if (this.hover === null || this.panning) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(
      this.hover.x,
      this.hover.y,
      Math.max(2, (diameter / 2) * this.scale()),
      0,
      7,
    );
    ctx.stroke();
  }
}

/** Collects the points of a freehand outline, one per tile it crosses. */
export class OutlineRecorder {
  points: number[] = [];

  start(x: number, y: number) {
    this.points = [x, y];
  }

  add(x: number, y: number) {
    const n = this.points.length;
    if (n >= MAX_OUTLINE_POINTS * 2) return;
    if (this.points[n - 2] === x && this.points[n - 1] === y) return;
    this.points.push(x, y);
  }

  clear() {
    this.points = [];
  }

  /** Whether the outline encloses anything: at least three points. */
  isClosedShape(): boolean {
    return this.points.length >= 6;
  }
}

// Where the player last dragged a tool panel to, kept for the next tool.
let panelSpot: { left: number; top: number } | null = null;

/**
 * The shared look of a map tool's panel, above the game's top bar. The
 * player can drag it anywhere by any spot that isn't a button or a field.
 */
export function createToolPanel(): HTMLDivElement {
  const panel = document.createElement("div");
  panel.style.cssText =
    "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2000;" +
    "background:rgba(17,24,39,.94);color:#fff;border-radius:10px;padding:10px 12px;" +
    "font:14px sans-serif;width:min(460px,calc(100vw - 24px));box-shadow:0 6px 20px rgba(0,0,0,.5);" +
    "cursor:move;touch-action:none;user-select:none";
  panel.title = translateText("map_tools.drag_panel");
  if (panelSpot !== null) placePanel(panel, panelSpot.left, panelSpot.top);
  // Typing must not reach the game's keyboard shortcuts.
  panel.addEventListener("keydown", (ev) => ev.stopPropagation());
  panel.addEventListener("keyup", (ev) => ev.stopPropagation());

  let grab: { dx: number; dy: number; id: number } | null = null;
  panel.addEventListener("pointerdown", (ev) => {
    const target = ev.target as HTMLElement;
    if (target.closest("button, input, select, textarea, label")) return;
    const r = panel.getBoundingClientRect();
    grab = {
      dx: ev.clientX - r.left,
      dy: ev.clientY - r.top,
      id: ev.pointerId,
    };
    panel.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  });
  panel.addEventListener("pointermove", (ev) => {
    if (grab === null || ev.pointerId !== grab.id) return;
    placePanel(panel, ev.clientX - grab.dx, ev.clientY - grab.dy);
  });
  const drop = (ev: PointerEvent) => {
    if (grab === null || ev.pointerId !== grab.id) return;
    grab = null;
    const r = panel.getBoundingClientRect();
    panelSpot = { left: r.left, top: r.top };
  };
  panel.addEventListener("pointerup", drop);
  panel.addEventListener("pointercancel", drop);
  return panel;
}

/** Puts the panel's top-left corner at (left, top), kept on screen. */
function placePanel(panel: HTMLElement, left: number, top: number) {
  const r = panel.getBoundingClientRect();
  const w = r.width || Math.min(460, innerWidth - 24);
  const h = r.height || 100;
  panel.style.transform = "none";
  panel.style.left = `${Math.max(0, Math.min(left, innerWidth - w))}px`;
  panel.style.top = `${Math.max(0, Math.min(top, innerHeight - Math.min(h, 60)))}px`;
}

export function toolButton(id: string, label: string): string {
  return `<button data-id="${id}" style="min-height:34px;padding:4px 10px;border-radius:6px;border:1px solid #475569;background:#1f2937;color:#fff;cursor:pointer">${label}</button>`;
}

/** Highlights the button of the chosen tool among `ids`. */
export function markChosen(
  panel: HTMLElement,
  ids: readonly string[],
  chosen: string,
) {
  panel.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
    const id = b.dataset.id ?? "";
    if (!ids.includes(id)) return;
    b.style.background = id === chosen ? "#e2e8f0" : "#1f2937";
    b.style.color = id === chosen ? "#111827" : "#fff";
  });
}

/**
 * Calls `visit` for each tile of a round brush `diameter` tiles across,
 * centred on tile (cx, cy). A diameter of 1 is a single tile.
 */
export function forEachTileInBrush(
  cx: number,
  cy: number,
  diameter: number,
  visit: (x: number, y: number) => void,
) {
  const half = diameter / 2;
  const reach = Math.ceil(half);
  const limit = half * half;
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      if (dx * dx + dy * dy <= limit) visit(cx + dx, cy + dy);
    }
  }
}

/**
 * A brush size row: a slider and a box to type the size, in tiles across.
 * Bind it with bindBrushSize().
 */
export function brushSizeRow(diameter: number, max: number): string {
  return `
    <label data-id="brush-row" style="display:flex;gap:8px;align-items:center;margin-top:8px">
      ${translateText("map_tools.brush_size")}
      <input data-id="brush-slider" type="range" min="1" max="${max}" value="${diameter}" style="flex:1;min-width:60px">
      <input data-id="brush-box" type="number" min="1" max="${max}" value="${diameter}" style="width:72px;padding:3px 6px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#fff">
      <span style="color:#94a3b8;font-size:12px">${translateText("map_tools.tiles")}</span>
    </label>`;
}

export function bindBrushSize(
  panel: HTMLElement,
  max: number,
  onChange: (diameter: number) => void,
) {
  const slider = panel.querySelector<HTMLInputElement>(
    '[data-id="brush-slider"]',
  )!;
  const box = panel.querySelector<HTMLInputElement>('[data-id="brush-box"]')!;
  slider.addEventListener("input", () => {
    box.value = slider.value;
    onChange(Number(slider.value));
  });
  box.addEventListener("input", () => {
    const typed = Math.floor(Number(box.value));
    if (!Number.isFinite(typed) || typed < 1) return;
    const d = Math.min(max, typed);
    slider.value = String(d);
    onChange(d);
  });
  box.addEventListener("change", () => {
    box.value = slider.value;
  });
}

/**
 * Stamps the brush along the straight line from tile `from` to tile `to`,
 * so a fast drag leaves no gaps between pointer events.
 */
export function forEachTileAlongStroke(
  from: { x: number; y: number } | null,
  to: { x: number; y: number },
  diameter: number,
  visit: (x: number, y: number) => void,
) {
  if (from === null) {
    forEachTileInBrush(to.x, to.y, diameter, visit);
    return;
  }
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const spacing = Math.max(1, diameter / 3);
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / spacing));
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(from.x + (dx * i) / steps);
    const y = Math.round(from.y + (dy * i) / steps);
    forEachTileInBrush(x, y, diameter, visit);
  }
}
