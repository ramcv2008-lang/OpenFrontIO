import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Cell } from "@openfront/engine-api/game/GameTypes";
import { forEachTileInOutline } from "@openfront/engine-lib/game/Outline";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendSecedeIntentEvent } from "../Transport";
import { translateText } from "../Utils";
import { GameView, PlayerView } from "../view";
import {
  createToolPanel,
  MapEditOverlay,
  markChosen,
  OutlineRecorder,
  toolButton,
} from "./MapEditOverlay";

/** Opens the painter for a new country, starting from `parent`'s land. */
export class StartSecessionPaintEvent implements GameEvent {
  constructor(
    public readonly parent: PlayerView,
    public readonly tile: TileRef,
  ) {}
}

type Tool = "paint" | "outline" | "erase" | "move";
const TOOLS: Tool[] = ["paint", "outline", "erase", "move"];

const MIN_TILES = 20;
const MAX_NAME = 32;

/**
 * The player marks the land that breaks away as a new country, and may name
 * it: with a brush, or by drawing an outline around it. Bound to one
 * country, only that country's tiles are taken; across borders, the tiles
 * of any country (never free land). The game is paused meanwhile.
 */
export class SecessionPaintController implements Controller {
  private parent: PlayerView | null = null;
  private selected = new Set<TileRef>();
  private tool: Tool = "paint";
  private acrossBorders = false;
  private radius = 6;
  private outline = new OutlineRecorder();
  private drawingOutline = false;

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
    this.selected = new Set();
    this.acrossBorders = false;
    this.overlay.open();
    this.buildPanel();
    this.setTool("paint");
    this.brush(new Cell(this.game.x(e.tile), this.game.y(e.tile)));
  }

  private close() {
    this.overlay.close();
    this.panel?.remove();
    this.panel = null;
    this.parent = null;
    this.outline.clear();
    this.drawingOutline = false;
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
      <label style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer">
        <input data-id="across" type="checkbox" style="width:18px;height:18px">
        ${translateText("secession.across_borders")}
      </label>
      <label data-id="brush-row" style="display:flex;gap:8px;align-items:center;margin-top:8px">
        ${translateText("secession.brush")}
        <input data-id="radius" type="range" min="1" max="40" value="${this.radius}" style="flex:1">
      </label>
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
      else if (id === "ok") this.confirm();
      else if (id === "clear") {
        this.selected.clear();
        this.updateCount();
      } else if (id === "cancel") this.close();
    });
    panel
      .querySelector<HTMLInputElement>('[data-id="radius"]')!
      .addEventListener("input", (ev) => {
        this.radius = Number((ev.target as HTMLInputElement).value);
      });
    panel
      .querySelector<HTMLInputElement>('[data-id="across"]')!
      .addEventListener("change", (ev) => {
        this.acrossBorders = (ev.target as HTMLInputElement).checked;
        if (!this.acrossBorders) this.dropUnpaintable();
        this.updateTitle();
        this.updateCount();
      });
    panel.querySelector<HTMLInputElement>('[data-id="name"]')!.placeholder =
      translateText("secession.name_placeholder", {
        name: this.parent!.displayName(),
      });
    document.body.appendChild(panel);
    this.panel = panel;
    this.updateTitle();
  }

  private updateTitle() {
    if (this.panel === null || this.parent === null) return;
    this.panel.querySelector('[data-id="title"]')!.textContent = this
      .acrossBorders
      ? translateText("secession.title_across")
      : translateText("secession.title", { name: this.parent.displayName() });
  }

  private setTool(tool: Tool) {
    this.tool = tool;
    this.overlay.setPassThrough(tool === "move");
    if (this.panel === null) return;
    markChosen(this.panel, TOOLS, tool);
    this.panel.querySelector<HTMLElement>(
      '[data-id="brush-row"]',
    )!.style.display = tool === "paint" || tool === "erase" ? "flex" : "none";
    this.panel.querySelector('[data-id="hint"]')!.textContent = translateText(
      tool === "outline" ? "secession.outline_hint" : "secession.hint",
    );
  }

  /** Whether tile `t` may join the new country. */
  private paintable(t: TileRef): boolean {
    if (!this.game.isLand(t)) return false;
    const owner = this.game.owner(t);
    if (!owner.isPlayer()) return false;
    if (this.acrossBorders) return true;
    return (owner as PlayerView).id() === this.parent?.id();
  }

  private dropUnpaintable() {
    for (const t of this.selected) {
      if (!this.paintable(t)) this.selected.delete(t);
    }
  }

  private down(x: number, y: number) {
    if (this.tool === "outline") {
      const c = this.overlay.toWorld(x, y);
      this.outline.start(c.x, c.y);
      this.drawingOutline = true;
    } else {
      this.brush(this.overlay.toWorld(x, y));
    }
  }

  private drag(x: number, y: number) {
    const c = this.overlay.toWorld(x, y);
    if (this.drawingOutline) this.outline.add(c.x, c.y);
    else this.brush(c);
  }

  private up() {
    if (!this.drawingOutline) return;
    this.drawingOutline = false;
    if (this.outline.isClosedShape()) {
      forEachTileInOutline(this.outline.points, (x, y) => {
        if (!this.game.isValidCoord(x, y)) return;
        const t = this.game.ref(x, y);
        if (this.paintable(t)) this.selected.add(t);
      });
      this.updateCount();
    }
    this.outline.clear();
  }

  private brush(center: Cell) {
    if (this.parent === null) return;
    const r = this.radius;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = center.x + dx;
        const y = center.y + dy;
        if (!this.game.isValidCoord(x, y)) continue;
        const t = this.game.ref(x, y);
        if (this.tool === "erase") this.selected.delete(t);
        else if (this.paintable(t)) this.selected.add(t);
      }
    }
    this.updateCount();
  }

  private updateCount() {
    if (this.parent === null || this.panel === null) return;
    const count = this.selected.size;
    this.panel.querySelector('[data-id="count"]')!.textContent = this
      .acrossBorders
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
    ctx.fillStyle = "rgba(255, 230, 90, 0.55)";
    this.overlay.fillTiles(
      ctx,
      [...this.selected].map((t) => ({ x: this.game.x(t), y: this.game.y(t) })),
    );
    if (this.drawingOutline) {
      ctx.strokeStyle = "#ffe066";
      ctx.lineWidth = 2;
      this.overlay.strokeOutline(ctx, this.outline.points, false);
    } else if (this.tool === "paint" || this.tool === "erase") {
      this.overlay.strokeBrush(
        ctx,
        this.radius,
        this.tool === "paint" ? "#ffe066" : "#ffffff",
      );
    }
  }
}
