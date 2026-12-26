import { TileRef } from "@openfront/engine-api/game/GameMap";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import {
  SendEditCountryIntentEvent,
  SendForceRelationIntentEvent,
  SendPaintOwnerIntentEvent,
  SendSpawnCountryIntentEvent,
} from "../Transport";
import { translateText } from "../Utils";
import { GameView, PlayerView } from "../view";
import {
  bindBrushSize,
  brushSizeRow,
  createToolPanel,
  forEachTileAlongStroke,
  MapEditOverlay,
  markChosen,
  toolButton,
} from "./MapEditOverlay";

export type CountryTool = "edit" | "paint" | "spawn" | "relation";

/** Opens one of creative mode's country tools. */
export class StartCountryToolEvent implements GameEvent {
  constructor(public readonly tool: CountryTool) {}
}

// The most tiles one paint stroke sends, and the widest brush.
const MAX_STROKE = 200_000;
const MAX_DIAMETER = 201;
// Radius of a placed country; matches the engine's SPAWN_RADIUS.
const SPAWN_RADIUS = 5;

const INPUT_STYLE =
  "padding:4px 8px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#fff";

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
}

/**
 * Creative mode's country tools:
 * - edit: click a country, rename it, pick its colour;
 * - paint: pick a country (or nobody), then paint land straight to it;
 * - spawn: click anywhere to place a new country;
 * - relation: pick two countries, make them fight or make peace.
 */
export class CountryToolsController implements Controller {
  private tool: CountryTool = "edit";
  private overlay: MapEditOverlay;
  private panel: HTMLDivElement | null = null;
  // Whether the mouse moves the map instead of using the tool.
  private moving = false;

  // edit
  private editing: PlayerView | null = null;
  // paint: the country painted land goes to; null is nobody.
  private painter: PlayerView | null = null;
  private picking = true;
  private stroke = new Set<TileRef>();
  private diameter = 9;
  private last: { x: number; y: number } | null = null;
  // relation
  private pair: PlayerView[] = [];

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
    this.eventBus.on(StartCountryToolEvent, (e) => this.show(e.tool));
    this.eventBus.on(CloseViewEvent, () => this.close());
  }

  dispose() {
    this.close();
  }

  private show(tool: CountryTool) {
    this.close();
    this.tool = tool;
    this.editing = null;
    this.painter = null;
    this.picking = true;
    this.pair = [];
    this.overlay.open();
    this.render();
  }

  private close() {
    this.overlay.close();
    this.panel?.remove();
    this.panel = null;
    this.stroke = new Set();
    this.moving = false;
  }

  private countryAt(x: number, y: number): PlayerView | null {
    const c = this.overlay.toWorld(x, y);
    if (!this.game.isValidCoord(c.x, c.y)) return null;
    const owner = this.game.owner(this.game.ref(c.x, c.y));
    if (!owner.isPlayer()) return null;
    const p = owner as PlayerView;
    return p.isAlive() ? p : null;
  }

  // ---- panel ----

  private render() {
    this.panel?.remove();
    const panel = createToolPanel();
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">${translateText(`country_tools.${this.tool}_title`)}</div>
      <div style="color:#94a3b8;font-size:12px;max-width:320px;margin-bottom:6px">${translateText(`country_tools.${this.tool}_hint`)}</div>
      ${this.body()}
      <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
        ${toolButton("use", translateText("country_tools.use_tool"))}
        ${toolButton("move", translateText("secession.move_map"))}
        ${toolButton("done", translateText("terraform.done"))}
      </div>`;
    panel.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      if (id !== undefined) this.button(id);
    });
    if (this.tool === "paint" && !this.picking) {
      bindBrushSize(panel, MAX_DIAMETER, (d) => (this.diameter = d));
    }
    document.body.appendChild(panel);
    this.panel = panel;
    markChosen(panel, ["use", "move"], this.moving ? "move" : "use");
  }

  private body(): string {
    switch (this.tool) {
      case "edit": {
        const p = this.editing;
        if (p === null) {
          return `<div style="color:#cbd5e1">${translateText("country_tools.click_country")}</div>`;
        }
        return `
          <div style="display:flex;flex-direction:column;gap:6px">
            <label>${translateText("country_tools.name")}
              <input data-id="name" maxlength="40" value="${escapeHtml(p.displayName())}" style="${INPUT_STYLE};width:100%">
            </label>
            <label style="display:flex;gap:8px;align-items:center">${translateText("country_tools.colour")}
              <input data-id="colour" type="color" value="${p.territoryColor().toHex().slice(0, 7)}">
            </label>
            <div style="display:flex;gap:6px">
              ${toolButton("apply", translateText("country_tools.apply"))}
              ${toolButton("reset_colour", translateText("country_tools.reset_colour"))}
            </div>
          </div>`;
      }
      case "paint": {
        const who =
          this.painter === null
            ? translateText("country_tools.nobody")
            : escapeHtml(this.painter.displayName());
        return `
          <div style="color:#cbd5e1;margin-bottom:6px">${translateText("country_tools.painting_for", { name: who })}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${toolButton("pick", translateText("country_tools.pick_country"))}
            ${toolButton("nobody", translateText("country_tools.nobody"))}
          </div>
          ${this.picking ? `<div style="margin-top:6px;color:#fde68a">${translateText("country_tools.click_country")}</div>` : brushSizeRow(this.diameter, MAX_DIAMETER)}`;
      }
      case "spawn":
        return `
          <label>${translateText("country_tools.new_name")}
            <input data-id="name" maxlength="40" placeholder="${translateText("country_tools.new_name_placeholder")}" style="${INPUT_STYLE};width:100%">
          </label>`;
      case "relation": {
        const names = [0, 1].map((i) =>
          this.pair[i]
            ? escapeHtml(this.pair[i].displayName())
            : translateText("country_tools.not_chosen"),
        );
        const ready = this.pair.length === 2;
        return `
          <div style="color:#cbd5e1">1. ${names[0]}<br>2. ${names[1]}</div>
          <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
            ${ready ? toolButton("war", translateText("country_tools.war")) : ""}
            ${ready ? toolButton("peace", translateText("country_tools.peace")) : ""}
            ${toolButton("clear", translateText("country_tools.start_over"))}
          </div>`;
      }
    }
  }

  private button(id: string) {
    switch (id) {
      case "done":
        this.close();
        return;
      case "use":
      case "move":
        this.moving = id === "move";
        this.overlay.setPassThrough(this.moving);
        if (this.panel) markChosen(this.panel, ["use", "move"], id);
        return;
      case "apply":
      case "reset_colour": {
        const p = this.editing;
        if (p === null || this.panel === null) return;
        const name =
          this.panel.querySelector<HTMLInputElement>('[data-id="name"]')
            ?.value ?? "";
        const colour =
          id === "reset_colour"
            ? null
            : (this.panel.querySelector<HTMLInputElement>('[data-id="colour"]')
                ?.value ?? null);
        this.eventBus.emit(
          new SendEditCountryIntentEvent(p.id(), name, colour),
        );
        return;
      }
      case "pick":
        this.picking = true;
        this.render();
        return;
      case "nobody":
        this.painter = null;
        this.picking = false;
        this.render();
        return;
      case "war":
      case "peace":
        if (this.pair.length === 2) {
          this.eventBus.emit(
            new SendForceRelationIntentEvent(
              this.pair[0].id(),
              this.pair[1].id(),
              id,
            ),
          );
          this.pair = [];
          this.render();
        }
        return;
      case "clear":
        this.pair = [];
        this.render();
        return;
    }
  }

  // ---- map input ----

  private down(x: number, y: number) {
    switch (this.tool) {
      case "edit": {
        const p = this.countryAt(x, y);
        if (p !== null) {
          this.editing = p;
          this.render();
        }
        return;
      }
      case "paint":
        if (this.picking) {
          const p = this.countryAt(x, y);
          if (p !== null) {
            this.painter = p;
            this.picking = false;
            this.render();
          }
          return;
        }
        this.brushAt(x, y);
        return;
      case "spawn": {
        const c = this.overlay.toWorld(x, y);
        if (!this.game.isValidCoord(c.x, c.y)) return;
        const name =
          this.panel?.querySelector<HTMLInputElement>('[data-id="name"]')
            ?.value ?? "";
        this.eventBus.emit(
          new SendSpawnCountryIntentEvent(this.game.ref(c.x, c.y), name),
        );
        return;
      }
      case "relation": {
        const p = this.countryAt(x, y);
        if (p === null || this.pair.includes(p)) return;
        this.pair = this.pair.length >= 2 ? [p] : [...this.pair, p];
        this.render();
        return;
      }
    }
  }

  private drag(x: number, y: number) {
    if (this.tool === "paint" && !this.picking) this.brushAt(x, y);
  }

  private up() {
    if (this.tool !== "paint") return;
    this.last = null;
    const tiles = [...this.stroke];
    this.stroke = new Set();
    if (tiles.length === 0) return;
    this.eventBus.emit(
      new SendPaintOwnerIntentEvent(tiles, this.painter?.id() ?? null),
    );
  }

  private brushAt(screenX: number, screenY: number) {
    const c = this.overlay.toWorld(screenX, screenY);
    const from = this.last;
    this.last = { x: c.x, y: c.y };
    forEachTileAlongStroke(from, c, this.diameter, (x, y) => {
      if (!this.game.isValidCoord(x, y)) return;
      const t = this.game.ref(x, y);
      if (this.stroke.size >= MAX_STROKE) return;
      if (this.game.isLand(t) && !this.game.isImpassable(t)) {
        this.stroke.add(t);
      }
    });
  }

  private draw(ctx: CanvasRenderingContext2D) {
    if (this.moving) return;
    const hover = this.overlay.hover;
    if (this.tool === "paint" && !this.picking) {
      ctx.fillStyle =
        this.painter === null
          ? "rgba(255,255,255,0.5)"
          : this.painter.territoryColor().alpha(0.7).toRgbString();
      this.overlay.fillTiles(
        ctx,
        [...this.stroke].map((t) => ({
          x: this.game.x(t),
          y: this.game.y(t),
        })),
      );
      this.overlay.strokeBrush(ctx, this.diameter, "#fff");
      return;
    }
    if (this.tool === "spawn") {
      this.overlay.strokeBrush(ctx, SPAWN_RADIUS * 2 + 1, "#fde68a");
      return;
    }
    if (hover === null) return;
    const p = this.countryAt(hover.x, hover.y);
    if (p === null) return;
    ctx.font = "bold 14px sans-serif";
    ctx.fillStyle = "#fde68a";
    ctx.strokeStyle = "rgba(0,0,0,0.8)";
    ctx.lineWidth = 3;
    ctx.strokeText(p.displayName(), hover.x + 12, hover.y - 10);
    ctx.fillText(p.displayName(), hover.x + 12, hover.y - 10);
  }
}
