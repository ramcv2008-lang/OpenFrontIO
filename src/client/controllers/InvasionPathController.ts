import { TileRef } from "@openfront/engine-api/game/GameMap";
import { renderTroops } from "@openfront/engine-lib/Format";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendAttackIntentEvent } from "../Transport";
import { UIState } from "../UIState";
import { translateText } from "../Utils";
import { GameView, PlayerView } from "../view";
import {
  bindBrushSize,
  brushSizeRow,
  createToolPanel,
  MapEditOverlay,
  markChosen,
  OutlineRecorder,
  toolButton,
} from "./MapEditOverlay";

/** Opens the planner for an invasion of `target`. */
export class StartInvasionPathEvent implements GameEvent {
  constructor(
    public readonly target: PlayerView,
    public readonly tile: TileRef,
  ) {}
}

// What the engine keeps of a path (AttackExecution's MAX_FOCUS_POINTS).
const MAX_POINTS = 200;
const MAX_WIDTH = 200;

type Tool = "draw" | "move";
const TOOLS: Tool[] = ["draw", "move"];

/**
 * The player draws the main path of an invasion and picks its width, with
 * the game paused. The attack still advances on its whole front, but takes
 * the land along the path first. The troops sent are the usual attack share.
 */
export class InvasionPathController implements Controller {
  private target: PlayerView | null = null;
  private path = new OutlineRecorder();
  private drawing = false;
  private width = 15;
  private tool: Tool = "draw";

  private overlay: MapEditOverlay;
  private panel: HTMLDivElement | null = null;

  constructor(
    private game: GameView,
    private eventBus: EventBus,
    transformHandler: TransformHandler,
    private uiState: UIState,
  ) {
    this.overlay = new MapEditOverlay(eventBus, transformHandler, {
      down: (x, y) => {
        if (this.tool !== "draw") return;
        const c = this.overlay.toWorld(x, y);
        this.path.start(c.x, c.y);
        this.drawing = true;
      },
      drag: (x, y) => {
        if (!this.drawing) return;
        const c = this.overlay.toWorld(x, y);
        this.path.add(c.x, c.y);
      },
      up: () => {
        this.drawing = false;
        this.updateLaunch();
      },
      draw: (ctx) => this.draw(ctx),
    });
  }

  init() {
    this.eventBus.on(StartInvasionPathEvent, (e) => this.open(e));
    this.eventBus.on(CloseViewEvent, () => this.close());
  }

  dispose() {
    this.close();
  }

  private open(e: StartInvasionPathEvent) {
    this.close();
    this.target = e.target;
    this.path.clear();
    this.overlay.open();
    const panel = createToolPanel();
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">${translateText(
        "invasion.title",
        { name: e.target.displayName() },
      )}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${toolButton("draw", translateText("invasion.draw"))}
        ${toolButton("move", translateText("secession.move_map"))}
      </div>
      ${brushSizeRow(this.width, MAX_WIDTH)}
      <div data-id="troops" style="margin-top:6px;color:#cbd5e1"></div>
      <div style="margin-top:4px;color:#94a3b8;font-size:12px">${translateText("invasion.hint")}</div>
      <div style="display:flex;gap:6px;margin-top:8px">
        <button data-id="launch" style="min-height:36px;padding:4px 12px;border-radius:6px;border:0;background:#b91c1c;color:#fff;font-weight:700;cursor:pointer">${translateText("invasion.launch")}</button>
        ${toolButton("cancel", translateText("secession.cancel"))}
      </div>`;
    const row = panel.querySelector('[data-id="brush-row"]')!;
    row.firstChild!.textContent = translateText("invasion.width");
    row.querySelector("span")!.textContent = translateText(
      "invasion.width_unit",
    );
    panel.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      if (id === "draw" || id === "move") this.setTool(id);
      else if (id === "launch") this.launch();
      else if (id === "cancel") this.close();
    });
    bindBrushSize(panel, MAX_WIDTH, (d) => (this.width = d));
    document.body.appendChild(panel);
    this.panel = panel;
    this.setTool("draw");
    this.updateLaunch();
  }

  private close() {
    this.overlay.close();
    this.panel?.remove();
    this.panel = null;
    this.target = null;
    this.drawing = false;
    this.path.clear();
  }

  private setTool(tool: Tool) {
    this.tool = tool;
    this.overlay.setPassThrough(tool === "move");
    if (this.panel) markChosen(this.panel, TOOLS, tool);
  }

  private troops(): number {
    const me = this.game.myPlayer();
    return me === null ? 0 : this.uiState.attackRatio * me.troops();
  }

  private updateLaunch() {
    if (this.panel === null) return;
    this.panel.querySelector('[data-id="troops"]')!.textContent = translateText(
      "invasion.troops",
      { troops: renderTroops(this.troops()) },
    );
    const ok =
      this.panel.querySelector<HTMLButtonElement>('[data-id="launch"]')!;
    const ready = this.path.points.length >= 4;
    ok.disabled = !ready;
    ok.style.opacity = ready ? "1" : ".45";
  }

  /** The path cut down to what the engine keeps, ends included. */
  private simplified(): number[] {
    const p = this.path.points;
    const n = p.length / 2;
    if (n <= MAX_POINTS) return [...p];
    const out: number[] = [];
    for (let i = 0; i < MAX_POINTS; i++) {
      const k = Math.round((i * (n - 1)) / (MAX_POINTS - 1));
      out.push(p[2 * k], p[2 * k + 1]);
    }
    return out;
  }

  private launch() {
    const target = this.target;
    if (target === null || this.path.points.length < 4) return;
    const troops = this.troops();
    const path = this.simplified();
    const width = this.width;
    // Resume first: a paused game drops an attack order.
    this.close();
    this.eventBus.emit(
      new SendAttackIntentEvent(target.id(), troops, path, width),
    );
  }

  private draw(ctx: CanvasRenderingContext2D) {
    const p = this.path.points;
    if (p.length >= 4) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(239, 68, 68, 0.35)";
      ctx.lineWidth = Math.max(3, this.width * this.overlay.scale());
      this.overlay.strokeOutline(ctx, p, false);
      ctx.strokeStyle = "#fca5a5";
      ctx.lineWidth = 2;
      this.overlay.strokeOutline(ctx, p, false);
      const end = this.overlay.toScreen(
        p[p.length - 2] + 0.5,
        p[p.length - 1] + 0.5,
      );
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(end.x, end.y, 6, 0, 7);
      ctx.fill();
    }
    if (!this.drawing && this.tool === "draw") {
      this.overlay.strokeBrush(ctx, this.width, "#fca5a5");
    }
  }
}
