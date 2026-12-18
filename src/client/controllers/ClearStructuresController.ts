import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendClearStructuresIntentEvent } from "../Transport";
import { translateText } from "../Utils";
import { GameView } from "../view";
import {
  createToolPanel,
  MapEditOverlay,
  markChosen,
  OutlineRecorder,
  toolButton,
} from "./MapEditOverlay";

/** Opens the tool that removes buildings inside a drawn outline. */
export class StartClearStructuresEvent implements GameEvent {}

type Tool = "draw" | "move";
const TOOLS: Tool[] = ["draw", "move"];

/**
 * The player draws an outline, with the game paused; letting go of the
 * mouse removes every building inside it, whoever owns it.
 */
export class ClearStructuresController implements Controller {
  private outline = new OutlineRecorder();
  private drawing = false;
  private tool: Tool = "draw";

  private overlay: MapEditOverlay;
  private panel: HTMLDivElement | null = null;

  constructor(
    private game: GameView,
    private eventBus: EventBus,
    transformHandler: TransformHandler,
  ) {
    this.overlay = new MapEditOverlay(eventBus, transformHandler, {
      down: (x, y) => {
        if (this.tool !== "draw") return;
        const c = this.overlay.toWorld(x, y);
        this.outline.start(c.x, c.y);
        this.drawing = true;
      },
      drag: (x, y) => {
        if (!this.drawing) return;
        const c = this.overlay.toWorld(x, y);
        this.outline.add(c.x, c.y);
      },
      up: () => this.finish(),
      draw: (ctx) => {
        if (!this.drawing) return;
        ctx.strokeStyle = "#f87171";
        ctx.lineWidth = 2;
        this.overlay.strokeOutline(ctx, this.outline.points, false);
      },
    });
  }

  init() {
    this.eventBus.on(StartClearStructuresEvent, () => this.show());
    this.eventBus.on(CloseViewEvent, () => this.close());
  }

  dispose() {
    this.close();
  }

  private show() {
    this.close();
    this.overlay.open();
    const panel = createToolPanel();
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">${translateText("clear_structures.title")}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${toolButton("draw", translateText("clear_structures.draw"))}
        ${toolButton("move", translateText("secession.move_map"))}
      </div>
      <div style="margin-top:6px;color:#94a3b8;font-size:12px">${translateText("clear_structures.hint")}</div>
      <div data-id="result" style="margin-top:6px;color:#cbd5e1"></div>
      <div style="display:flex;gap:6px;margin-top:8px">
        ${toolButton("done", translateText("terraform.done"))}
      </div>`;
    panel.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      if (id === "done") this.close();
      else if (id === "draw" || id === "move") this.setTool(id);
    });
    document.body.appendChild(panel);
    this.panel = panel;
    this.setTool("draw");
  }

  private setTool(tool: Tool) {
    this.tool = tool;
    this.overlay.setPassThrough(tool === "move");
    if (this.panel) markChosen(this.panel, TOOLS, tool);
  }

  private close() {
    this.overlay.close();
    this.panel?.remove();
    this.panel = null;
    this.outline.clear();
    this.drawing = false;
  }

  private finish() {
    if (!this.drawing) return;
    this.drawing = false;
    const outline = this.outline.points;
    this.outline.clear();
    if (outline.length < 6) return;
    this.eventBus.emit(new SendClearStructuresIntentEvent(outline));
    if (this.panel) {
      this.panel.querySelector('[data-id="result"]')!.textContent =
        translateText("clear_structures.done");
    }
  }
}
