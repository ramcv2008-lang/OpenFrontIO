import { TileRef } from "@openfront/engine-api/game/GameMap";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendTerraformIntentEvent } from "../Transport";
import { translateText } from "../Utils";
import { GameView } from "../view";
import {
  createToolPanel,
  MapEditOverlay,
  markChosen,
  toolButton,
} from "./MapEditOverlay";

/** Opens the terraform brush at `tile`. */
export class StartTerraformEvent implements GameEvent {
  constructor(public readonly tile: TileRef) {}
}

type Terrain = "water" | "plains" | "highland" | "mountain";
type Tool = Terrain | "move";

const TERRAINS: Terrain[] = ["water", "plains", "highland", "mountain"];
const TOOLS: Tool[] = [...TERRAINS, "move"];
// The most tiles one stroke sends.
const MAX_STROKE = 200_000;

const PREVIEW: Record<Terrain, string> = {
  water: "rgba(59, 130, 246, 0.6)",
  plains: "rgba(132, 204, 22, 0.6)",
  highland: "rgba(202, 138, 4, 0.6)",
  mountain: "rgba(231, 229, 228, 0.7)",
};

/**
 * The player paints terrain, with the game paused: each stroke is applied
 * when the mouse button is let go. The brush takes the player's own land,
 * free land and water, never another country's land.
 */
export class TerraformController implements Controller {
  private stroke = new Set<TileRef>();
  private tool: Tool = "plains";
  private terrain: Terrain = "plains";
  private radius = 4;

  private overlay: MapEditOverlay;
  private panel: HTMLDivElement | null = null;

  constructor(
    private game: GameView,
    private eventBus: EventBus,
    transformHandler: TransformHandler,
  ) {
    this.overlay = new MapEditOverlay(eventBus, transformHandler, {
      down: (x, y) => this.brushAt(x, y),
      drag: (x, y) => this.brushAt(x, y),
      up: () => this.send(),
      draw: (ctx) => this.draw(ctx),
    });
  }

  init() {
    this.eventBus.on(StartTerraformEvent, () => this.show());
    this.eventBus.on(CloseViewEvent, () => this.close());
  }

  dispose() {
    this.close();
  }

  private show() {
    this.close();
    this.stroke = new Set();
    this.overlay.open();
    this.buildPanel();
    this.setTool(this.terrain);
  }

  private close() {
    this.overlay.close();
    this.panel?.remove();
    this.panel = null;
    this.stroke = new Set();
  }

  private buildPanel() {
    const panel = createToolPanel();
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">${translateText("terraform.title")}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${TERRAINS.map((t) => toolButton(t, translateText(`terraform.${t}`))).join("")}
        ${toolButton("move", translateText("secession.move_map"))}
      </div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:8px">
        ${translateText("secession.brush")}
        <input data-id="radius" type="range" min="1" max="30" value="${this.radius}" style="flex:1">
      </label>
      <div style="margin-top:6px;color:#94a3b8;font-size:12px">${translateText("terraform.hint")}</div>
      <div style="display:flex;gap:6px;margin-top:8px">
        ${toolButton("done", translateText("terraform.done"))}
      </div>`;
    panel.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      if (id === "done") this.close();
      else if (TOOLS.includes(id as Tool)) this.setTool(id as Tool);
    });
    panel
      .querySelector<HTMLInputElement>('[data-id="radius"]')!
      .addEventListener("input", (ev) => {
        this.radius = Number((ev.target as HTMLInputElement).value);
      });
    document.body.appendChild(panel);
    this.panel = panel;
  }

  private setTool(tool: Tool) {
    this.tool = tool;
    if (tool !== "move") this.terrain = tool;
    this.overlay.setPassThrough(tool === "move");
    if (this.panel) markChosen(this.panel, TOOLS, tool);
  }

  /** Whether the brush may take tile `t`: own land, free land or water. */
  private paintable(t: TileRef): boolean {
    if (this.game.isLand(t) && this.game.isImpassable(t)) return false;
    const owner = this.game.owner(t);
    if (!owner.isPlayer()) return true;
    return owner === this.game.myPlayer();
  }

  private brushAt(screenX: number, screenY: number) {
    const c = this.overlay.toWorld(screenX, screenY);
    const r = this.radius;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = c.x + dx;
        const y = c.y + dy;
        if (!this.game.isValidCoord(x, y)) continue;
        const t = this.game.ref(x, y);
        if (this.stroke.size < MAX_STROKE && this.paintable(t)) {
          this.stroke.add(t);
        }
      }
    }
  }

  private send() {
    const tiles = [...this.stroke].filter((t) => this.paintable(t));
    this.stroke = new Set();
    if (tiles.length === 0) return;
    this.eventBus.emit(new SendTerraformIntentEvent(tiles, this.terrain));
  }

  private draw(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = PREVIEW[this.terrain];
    this.overlay.fillTiles(
      ctx,
      [...this.stroke].map((t) => ({ x: this.game.x(t), y: this.game.y(t) })),
    );
    if (this.tool !== "move")
      this.overlay.strokeBrush(ctx, this.radius, "#fff");
  }
}
