import { TileRef } from "@openfront/engine-api/game/GameMap";
import { forEachTileInOutline } from "@openfront/engine-lib/game/Outline";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendSecedeIntentEvent } from "../Transport";
import { translateText } from "../Utils";
import { GameView, PlayerView } from "../view";
import {
  bindBrushSize,
  brushSizeRow,
  createToolPanel,
  forEachTileAlongStroke,
  MapEditOverlay,
  markChosen,
  OutlineRecorder,
  toolButton,
} from "./MapEditOverlay";

/**
 * Opens the painter for a new country. With a parent, it starts from that
 * country's land at `tile`; without one, the first land painted picks it.
 */
export class StartSecessionPaintEvent implements GameEvent {
  constructor(
    public readonly parent: PlayerView | null,
    public readonly tile: TileRef | null = null,
  ) {}
}

type Tool = "paint" | "outline" | "erase" | "move";
const TOOLS: Tool[] = ["paint", "outline", "erase", "move"];
type OutlineStyle = "line" | "brush";
const STYLES = ["outline-line", "outline-brush"];

const MIN_TILES = 20;
const MAX_NAME = 32;
const MAX_DIAMETER = 201;

/**
 * The player marks the land that breaks away as a new country, and may name
 * it: with a brush, or by drawing an outline around it (a thin line, or a
 * brush line whose tiles count too). Bound to one country, only that
 * country's tiles are taken; across borders, the tiles of any country
 * (never free land). The game is paused meanwhile.
 */
export class SecessionPaintController implements Controller {
  private parent: PlayerView | null = null;
  // Whether the tool was opened without a country: then the first land
  // painted picks it, and Clear lets the player pick again.
  private pickParent = false;
  private selected = new Set<TileRef>();
  private tool: Tool = "paint";
  private outlineStyle: OutlineStyle = "line";
  private acrossBorders = false;
  private diameter = 13;
  private outline = new OutlineRecorder();
  private drawingOutline = false;
  // Tiles under a brush-line outline, added along with what it encloses.
  private outlineTiles = new Set<TileRef>();
  private last: { x: number; y: number } | null = null;

  private overlay: MapEditOverlay;
  private panel: HTMLDivElement | null = null;

  constructor(
    private game: GameView,
    private eventBus: EventBus,
    transformHandler: TransformHandler,
  ) {
    this.overlay = new MapEditOverlay(eventBus, transformHandler, {
      down: (x, y) => this.down(x, y),
      drag: (x, y) => this.drag(x, y),
      up: () => this.up(),
      draw: (ctx) => this.draw(ctx),
    });
  }

  init() {
    this.eventBus.on(StartSecessionPaintEvent, (e) => this.open(e));
    this.eventBus.on(CloseViewEvent, () => this.close());
  }

  dispose() {
    this.close();
  }

  private open(e: StartSecessionPaintEvent) {
    this.close();
    this.parent = e.parent;
    this.pickParent = e.parent === null;
    this.selected = new Set();
    this.acrossBorders = false;
    this.overlay.open();
    this.buildPanel();
    this.setTool("paint");
    if (e.tile !== null) {
      this.stamp({ x: this.game.x(e.tile), y: this.game.y(e.tile) });
    }
  }

  private close() {
    this.overlay.close();
    this.panel?.remove();
    this.panel = null;
    this.parent = null;
    this.outline.clear();
    this.outlineTiles.clear();
    this.drawingOutline = false;
    this.last = null;
  }

  private buildPanel() {
    const panel = createToolPanel();
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px" data-id="title"></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${toolButton("paint", translateText("secession.paint"))}
        ${toolButton("outline", translateText("secession.outline"))}
        ${toolButton("erase", translateText("secession.erase"))}
        ${toolButton("move", translateText("secession.move_map"))}
      </div>
      <div data-id="style-row" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
        ${toolButton("outline-line", translateText("secession.outline_line"))}
        ${toolButton("outline-brush", translateText("secession.outline_brush"))}
      </div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer">
        <input data-id="across" type="checkbox" style="width:18px;height:18px">
        ${translateText("secession.across_borders")}
      </label>
      ${brushSizeRow(this.diameter, MAX_DIAMETER)}
      <input data-id="name" type="text" maxlength="${MAX_NAME}" style="width:100%;margin-top:8px;padding:6px 8px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#fff;font-size:16px">
      <div data-id="count" style="margin-top:6px;color:#cbd5e1"></div>
      <div data-id="hint" style="margin-top:4px;color:#94a3b8;font-size:12px"></div>
      <div style="display:flex;gap:6px;margin-top:8px">
        <button data-id="ok" style="min-height:36px;padding:4px 12px;border-radius:6px;border:0;background:#16a34a;color:#fff;font-weight:700;cursor:pointer">${translateText("secession.confirm")}</button>
        ${toolButton("clear", translateText("secession.clear"))}
        ${toolButton("cancel", translateText("secession.cancel"))}
      </div>`;
    panel.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      if (TOOLS.includes(id as Tool)) this.setTool(id as Tool);
      else if (id === "outline-line") this.setOutlineStyle("line");
      else if (id === "outline-brush") this.setOutlineStyle("brush");
      else if (id === "ok") this.confirm();
      else if (id === "clear") this.clear();
      else if (id === "cancel") this.close();
    });
    bindBrushSize(panel, MAX_DIAMETER, (d) => (this.diameter = d));
    panel
      .querySelector<HTMLInputElement>('[data-id="across"]')!
      .addEventListener("change", (ev) => {
        this.acrossBorders = (ev.target as HTMLInputElement).checked;
        if (!this.acrossBorders) this.dropUnpaintable();
        this.updateTexts();
      });
    document.body.appendChild(panel);
    this.panel = panel;
    this.setOutlineStyle(this.outlineStyle);
    this.updateTexts();
  }

  private clear() {
    this.selected.clear();
    if (this.pickParent) this.parent = null;
    this.updateTexts();
  }

  private updateTexts() {
    if (this.panel === null) return;
    const parentName = this.parent?.displayName() ?? "";
    this.panel.querySelector('[data-id="title"]')!.textContent = this
      .acrossBorders
      ? translateText("secession.title_across")
      : this.parent === null
        ? translateText("secession.title_pick")
        : translateText("secession.title", { name: parentName });
    this.panel.querySelector<HTMLInputElement>(
      '[data-id="name"]',
    )!.placeholder = translateText("secession.name_placeholder", {
      name: parentName || "…",
    });
    this.updateCount();
  }

  private setTool(tool: Tool) {
    this.tool = tool;
    this.overlay.setPassThrough(tool === "move");
    this.updateRows();
  }

  private setOutlineStyle(style: OutlineStyle) {
    this.outlineStyle = style;
    this.updateRows();
  }

  private usesBrush(): boolean {
    return (
      this.tool === "paint" ||
      this.tool === "erase" ||
      (this.tool === "outline" && this.outlineStyle === "brush")
    );
  }

  private updateRows() {
    if (this.panel === null) return;
    markChosen(this.panel, TOOLS, this.tool);
    markChosen(this.panel, STYLES, `outline-${this.outlineStyle}`);
    this.panel.querySelector<HTMLElement>(
      '[data-id="style-row"]',
    )!.style.display = this.tool === "outline" ? "flex" : "none";
    this.panel.querySelector<HTMLElement>(
      '[data-id="brush-row"]',
    )!.style.display = this.usesBrush() ? "flex" : "none";
    this.panel.querySelector('[data-id="hint"]')!.textContent = translateText(
      this.tool === "outline" ? "secession.outline_hint" : "secession.hint",
    );
  }

  /** Whether tile `t` may join the new country. */
  private paintable(t: TileRef): boolean {
    if (!this.game.isLand(t)) return false;
    const owner = this.game.owner(t);
    if (!owner.isPlayer()) return false;
    if (this.acrossBorders || this.parent === null) return true;
    return (owner as PlayerView).id() === this.parent.id();
  }

  /** Adds tile `t` if it may join; the first one may pick the country. */
  private add(t: TileRef) {
    if (!this.paintable(t)) return;
    if (this.parent === null) {
      this.parent = this.game.owner(t) as PlayerView;
      this.updateTexts();
      if (!this.paintable(t)) return;
    }
    this.selected.add(t);
  }

  private dropUnpaintable() {
    for (const t of this.selected) {
      if (!this.paintable(t)) this.selected.delete(t);
    }
  }

  private down(x: number, y: number) {
    const c = this.overlay.toWorld(x, y);
    this.last = null;
    if (this.tool === "outline") {
      this.outline.start(c.x, c.y);
      this.outlineTiles.clear();
      this.drawingOutline = true;
      if (this.outlineStyle === "brush") this.stampOutline(c);
    } else {
      this.stamp(c);
    }
  }

  private drag(x: number, y: number) {
    const c = this.overlay.toWorld(x, y);
    if (this.drawingOutline) {
      this.outline.add(c.x, c.y);
      if (this.outlineStyle === "brush") this.stampOutline(c);
    } else {
      this.stamp(c);
    }
  }

  private up() {
    this.last = null;
    if (!this.drawingOutline) return;
    this.drawingOutline = false;
    for (const t of this.outlineTiles) this.add(t);
    if (this.outline.isClosedShape()) {
      forEachTileInOutline(this.outline.points, (x, y) => {
        if (this.game.isValidCoord(x, y)) this.add(this.game.ref(x, y));
      });
    }
    this.outline.clear();
    this.outlineTiles.clear();
    this.updateCount();
  }

  /** The brush (paint or erase) at tile c, joined to the last one. */
  private stamp(c: { x: number; y: number }) {
    const from = this.last;
    this.last = { x: c.x, y: c.y };
    forEachTileAlongStroke(from, c, this.diameter, (x, y) => {
      if (!this.game.isValidCoord(x, y)) return;
      const t = this.game.ref(x, y);
      if (this.tool === "erase") this.selected.delete(t);
      else this.add(t);
    });
    this.updateCount();
  }

  /** A brush-line outline: its tiles are kept until the loop is done. */
  private stampOutline(c: { x: number; y: number }) {
    const from = this.last;
    this.last = { x: c.x, y: c.y };
    forEachTileAlongStroke(from, c, this.diameter, (x, y) => {
      if (this.game.isValidCoord(x, y)) {
        this.outlineTiles.add(this.game.ref(x, y));
      }
    });
  }

  private updateCount() {
    if (this.panel === null) return;
    const count = this.selected.size;
    this.panel.querySelector('[data-id="count"]')!.textContent =
      this.acrossBorders || this.parent === null
        ? translateText("secession.count_across", { count })
        : translateText("secession.count", {
            count,
            total: this.parent.numTilesOwned(),
          });
    const ok = this.panel.querySelector<HTMLButtonElement>('[data-id="ok"]')!;
    const valid = count >= MIN_TILES;
    ok.disabled = !valid;
    ok.style.opacity = valid ? "1" : ".45";
  }

  private confirm() {
    const parent = this.parent;
    if (parent === null || this.panel === null) return;
    const tiles = [...this.selected].filter((t) => this.paintable(t));
    if (tiles.length < MIN_TILES) return;
    const name = this.panel
      .querySelector<HTMLInputElement>('[data-id="name"]')!
      .value.trim()
      .slice(0, MAX_NAME);
    this.eventBus.emit(
      new SendSecedeIntentEvent(parent, tiles, name, this.acrossBorders),
    );
    this.close();
  }

  private draw(ctx: CanvasRenderingContext2D) {
    const xy = (t: TileRef) => ({ x: this.game.x(t), y: this.game.y(t) });
    ctx.fillStyle = "rgba(255, 230, 90, 0.55)";
    this.overlay.fillTiles(ctx, [...this.selected].map(xy));
    if (this.drawingOutline) {
      if (this.outlineStyle === "brush") {
        ctx.fillStyle = "rgba(255, 224, 102, 0.75)";
        this.overlay.fillTiles(ctx, [...this.outlineTiles].map(xy));
      }
      ctx.strokeStyle = "#ffe066";
      ctx.lineWidth = 2;
      this.overlay.strokeOutline(ctx, this.outline.points, false);
    } else if (this.usesBrush()) {
      this.overlay.strokeBrush(
        ctx,
        this.diameter,
        this.tool === "erase" ? "#ffffff" : "#ffe066",
      );
    }
  }
}
