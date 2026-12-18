import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Cell } from "@openfront/engine-api/game/GameTypes";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent, DragEvent, ZoomEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendTerraformIntentEvent } from "../Transport";
import { translateText } from "../Utils";
import { GameView } from "../view";

/** Opens the terraform brush at `tile`. */
export class StartTerraformEvent implements GameEvent {
  constructor(public readonly tile: TileRef) {}
}

type Terrain = "water" | "plains" | "highland" | "mountain";
type Tool = Terrain | "move";

const TERRAINS: Terrain[] = ["water", "plains", "highland", "mountain"];
// The most tiles one stroke sends.
const MAX_STROKE = 200_000;

/**
 * The player paints terrain: each stroke is sent when the mouse button is
 * let go. The brush takes the player's own land, free land and water, never
 * another country's land.
 *
 * Like the new-country painter, a screen overlay takes the pointer: a left
 * drag paints, the wheel zooms, a right or middle drag moves the map, and
 * "Move map" hands the pointer back to the map (for touch).
 */
export class TerraformController implements Controller {
  private open = false;
  private stroke = new Set<TileRef>();
  private tool: Tool = "plains";
  private terrain: Terrain = "plains";
  private radius = 4;
  private painting = false;
  private panning: { x: number; y: number } | null = null;
  private hover: { x: number; y: number } | null = null;
  private frame = 0;

  private overlay: HTMLCanvasElement | null = null;
  private panel: HTMLDivElement | null = null;

  constructor(
    private game: GameView,
    private eventBus: EventBus,
    private transformHandler: TransformHandler,
  ) {}

  init() {
    this.eventBus.on(StartTerraformEvent, () => this.show());
    this.eventBus.on(CloseViewEvent, () => this.close());
  }

  dispose() {
    this.close();
  }

  private show() {
    this.close();
    this.open = true;
    this.stroke = new Set();
    this.buildDom();
    this.loop();
  }

  private close() {
    cancelAnimationFrame(this.frame);
    this.overlay?.remove();
    this.panel?.remove();
    this.overlay = null;
    this.panel = null;
    this.open = false;
    this.painting = false;
    this.panning = null;
    this.stroke = new Set();
  }

  private buildDom() {
    const overlay = document.createElement("canvas");
    overlay.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;z-index:40;cursor:crosshair;touch-action:none";
    overlay.addEventListener("pointerdown", (ev) => {
      overlay.setPointerCapture(ev.pointerId);
      if (ev.button === 0) {
        this.painting = true;
        this.brushAt(ev.clientX, ev.clientY);
      } else if (ev.button === 1 || ev.button === 2) {
        ev.preventDefault();
        this.panning = { x: ev.clientX, y: ev.clientY };
        overlay.style.cursor = "grabbing";
      }
    });
    overlay.addEventListener("pointermove", (ev) => {
      this.hover = { x: ev.clientX, y: ev.clientY };
      if (this.panning) {
        this.eventBus.emit(
          new DragEvent(
            ev.clientX - this.panning.x,
            ev.clientY - this.panning.y,
          ),
        );
        this.panning = { x: ev.clientX, y: ev.clientY };
      } else if (this.painting) {
        this.brushAt(ev.clientX, ev.clientY);
      }
    });
    const stop = () => {
      if (this.painting) this.send();
      this.painting = false;
      this.panning = null;
      overlay.style.cursor = "crosshair";
    };
    overlay.addEventListener("pointerup", stop);
    overlay.addEventListener("pointercancel", stop);
    overlay.addEventListener("pointerleave", () => (this.hover = null));
    overlay.addEventListener("contextmenu", (ev) => ev.preventDefault());
    overlay.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        this.eventBus.emit(new ZoomEvent(ev.clientX, ev.clientY, ev.deltaY));
      },
      { passive: false },
    );
    document.body.appendChild(overlay);
    this.overlay = overlay;

    const panel = document.createElement("div");
    panel.style.cssText =
      "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2000;" +
      "background:rgba(17,24,39,.94);color:#fff;border-radius:10px;padding:10px 12px;" +
      "font:14px sans-serif;width:min(440px,calc(100vw - 24px));box-shadow:0 6px 20px rgba(0,0,0,.5)";
    const btn = (id: string, label: string) =>
      `<button data-id="${id}" style="min-height:34px;padding:4px 10px;border-radius:6px;border:1px solid #475569;background:#1f2937;color:#fff;cursor:pointer">${label}</button>`;
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">${translateText("terraform.title")}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${TERRAINS.map((t) => btn(t, translateText(`terraform.${t}`))).join("")}
        ${btn("move", translateText("secession.move_map"))}
      </div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:8px">
        ${translateText("secession.brush")}
        <input data-id="radius" type="range" min="1" max="30" value="${this.radius}" style="flex:1">
      </label>
      <div style="margin-top:6px;color:#94a3b8;font-size:12px">${translateText("terraform.hint")}</div>
      <div style="display:flex;gap:6px;margin-top:8px">
        ${btn("done", translateText("terraform.done"))}
      </div>`;
    panel.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      if (id === "done") this.close();
      else if (id === "move" || TERRAINS.includes(id as Terrain)) {
        this.setTool(id as Tool);
      }
    });
    panel.addEventListener("keydown", (ev) => ev.stopPropagation());
    panel.addEventListener("keyup", (ev) => ev.stopPropagation());
    panel
      .querySelector<HTMLInputElement>('[data-id="radius"]')!
      .addEventListener("input", (ev) => {
        this.radius = Number((ev.target as HTMLInputElement).value);
      });
    document.body.appendChild(panel);
    this.panel = panel;
    this.setTool(this.terrain);
  }

  private setTool(tool: Tool) {
    this.tool = tool;
    if (tool !== "move") this.terrain = tool;
    if (this.overlay) {
      this.overlay.style.pointerEvents = tool === "move" ? "none" : "auto";
    }
    this.panel?.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
      const id = b.dataset.id;
      if (id === "done") return;
      b.style.background = id === tool ? "#e2e8f0" : "#1f2937";
      b.style.color = id === tool ? "#111827" : "#fff";
    });
  }

  /** Whether the brush may take tile `t`: own land, free land or water. */
  private paintable(t: TileRef): boolean {
    if (this.game.isLand(t) && this.game.isImpassable(t)) return false;
    const owner = this.game.owner(t);
    if (!owner.isPlayer()) return true;
    return owner === this.game.myPlayer();
  }

  private brushAt(screenX: number, screenY: number) {
    const c = this.transformHandler.screenToWorldCoordinates(screenX, screenY);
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

  private loop() {
    this.frame = requestAnimationFrame(() => {
      this.draw();
      if (this.open) this.loop();
    });
  }

  private draw() {
    const c = this.overlay;
    if (c === null) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== innerWidth * dpr || c.height !== innerHeight * dpr) {
      c.width = innerWidth * dpr;
      c.height = innerHeight * dpr;
    }
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const s = this.transformHandler.scale;
    ctx.fillStyle = PREVIEW[this.terrain];
    for (const t of this.stroke) {
      const p = this.transformHandler.worldToScreenCoordinates(
        new Cell(this.game.x(t), this.game.y(t)),
      );
      if (p.x < -s || p.y < -s || p.x > innerWidth || p.y > innerHeight) {
        continue;
      }
      ctx.fillRect(p.x, p.y, Math.ceil(s), Math.ceil(s));
    }
    if (this.hover && this.tool !== "move" && !this.panning) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.hover.x, this.hover.y, (this.radius + 0.5) * s, 0, 7);
      ctx.stroke();
    }
  }
}

const PREVIEW: Record<Terrain, string> = {
  water: "rgba(59, 130, 246, 0.6)",
  plains: "rgba(132, 204, 22, 0.6)",
  highland: "rgba(202, 138, 4, 0.6)",
  mountain: "rgba(231, 229, 228, 0.7)",
};
