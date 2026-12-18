import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Cell } from "@openfront/engine-api/game/GameTypes";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent, DragEvent, ZoomEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendSecedeIntentEvent } from "../Transport";
import { translateText } from "../Utils";
import { GameView, PlayerView } from "../view";

/** Opens the painter for a new country, starting from `parent`'s land. */
export class StartSecessionPaintEvent implements GameEvent {
  constructor(
    public readonly parent: PlayerView,
    public readonly tile: TileRef,
  ) {}
}

type Tool = "paint" | "erase" | "move";

const MIN_TILES = 20;
const MAX_NAME = 32;

/**
 * The player paints the land that breaks away as a new country, and may
 * name it. Bound to one country, the brush only takes that country's tiles;
 * across borders, it takes the tiles of any country (never free land).
 *
 * A screen-space overlay takes the pointer while painting, so a left drag
 * paints. The map still moves: the wheel zooms, a right or middle drag pans,
 * and "Move map" hands the pointer back to the map entirely (for touch).
 */
export class SecessionPaintController implements Controller {
  private parent: PlayerView | null = null;
  private selected = new Set<TileRef>();
  private tool: Tool = "paint";
  private acrossBorders = false;
  private radius = 6;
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
    this.tool = "paint";
    this.acrossBorders = false;
    this.buildDom();
    this.brush(new Cell(this.game.x(e.tile), this.game.y(e.tile)));
    this.loop();
  }

  private close() {
    cancelAnimationFrame(this.frame);
    this.overlay?.remove();
    this.panel?.remove();
    this.overlay = null;
    this.panel = null;
    this.parent = null;
    this.painting = false;
    this.panning = null;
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
      <div style="font-weight:700;margin-bottom:8px" data-id="title"></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${btn("paint", translateText("secession.paint"))}
        ${btn("erase", translateText("secession.erase"))}
        ${btn("move", translateText("secession.move_map"))}
      </div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer">
        <input data-id="across" type="checkbox" style="width:18px;height:18px">
        ${translateText("secession.across_borders")}
      </label>
      <label style="display:flex;gap:8px;align-items:center;margin-top:8px">
        ${translateText("secession.brush")}
        <input data-id="radius" type="range" min="1" max="40" value="${this.radius}" style="flex:1">
      </label>
      <input data-id="name" type="text" maxlength="${MAX_NAME}" style="width:100%;margin-top:8px;padding:6px 8px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#fff;font-size:16px">
      <div data-id="count" style="margin-top:6px;color:#cbd5e1"></div>
      <div style="margin-top:4px;color:#94a3b8;font-size:12px">${translateText("secession.hint")}</div>
      <div style="display:flex;gap:6px;margin-top:8px">
        <button data-id="ok" style="min-height:36px;padding:4px 12px;border-radius:6px;border:0;background:#16a34a;color:#fff;font-weight:700;cursor:pointer">${translateText("secession.confirm")}</button>
        ${btn("cancel", translateText("secession.cancel"))}
      </div>`;
    panel.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      if (id === "paint" || id === "erase" || id === "move") this.setTool(id);
      else if (id === "ok") this.confirm();
      else if (id === "cancel") this.close();
    });
    // Typing a name must not reach the game's keyboard shortcuts.
    panel.addEventListener("keydown", (ev) => ev.stopPropagation());
    panel.addEventListener("keyup", (ev) => ev.stopPropagation());
    panel
      .querySelector<HTMLInputElement>('[data-id="radius"]')!
      .addEventListener("input", (ev) => {
        this.radius = Number((ev.target as HTMLInputElement).value);
      });
    panel
      .querySelector<HTMLInputElement>('[data-id="across"]')!
      .addEventListener("change", (ev) => {
        this.acrossBorders = (ev.target as HTMLInputElement).checked;
        if (!this.acrossBorders) this.dropOtherCountries();
        this.updateTitle();
        this.updateCount();
      });
    const name = panel.querySelector<HTMLInputElement>('[data-id="name"]')!;
    name.placeholder = translateText("secession.name_placeholder", {
      name: this.parent!.displayName(),
    });
    document.body.appendChild(panel);
    this.panel = panel;
    this.updateTitle();
    this.setTool("paint");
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
    if (this.overlay) {
      this.overlay.style.pointerEvents = tool === "move" ? "none" : "auto";
    }
    this.panel?.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
      const id = b.dataset.id;
      if (id === "paint" || id === "erase" || id === "move") {
        b.style.background = id === tool ? "#e2e8f0" : "#1f2937";
        b.style.color = id === tool ? "#111827" : "#fff";
      }
    });
  }

  /** Whether the brush may take tile `t`. */
  private paintable(t: TileRef): boolean {
    if (!this.game.isLand(t)) return false;
    const owner = this.game.owner(t);
    if (!owner.isPlayer()) return false;
    if (this.acrossBorders) return true;
    return (owner as PlayerView).id() === this.parent?.id();
  }

  private dropOtherCountries() {
    for (const t of this.selected) {
      if (!this.paintable(t)) this.selected.delete(t);
    }
  }

  private brushAt(screenX: number, screenY: number) {
    this.brush(
      this.transformHandler.screenToWorldCoordinates(screenX, screenY),
    );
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

  private currentTiles(): TileRef[] {
    return [...this.selected].filter((t) => this.paintable(t));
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
    // Tiles that changed hands while the player painted no longer count.
    const tiles = this.currentTiles();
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

  private loop() {
    this.frame = requestAnimationFrame(() => {
      this.draw();
      if (this.overlay) this.loop();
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
    ctx.fillStyle = "rgba(255, 230, 90, 0.55)";
    for (const t of this.selected) {
      const p = this.transformHandler.worldToScreenCoordinates(
        new Cell(this.game.x(t), this.game.y(t)),
      );
      if (p.x < -s || p.y < -s || p.x > innerWidth || p.y > innerHeight) {
        continue;
      }
      ctx.fillRect(p.x, p.y, Math.ceil(s), Math.ceil(s));
    }
    if (this.hover && this.tool !== "move" && !this.panning) {
      ctx.strokeStyle = this.tool === "paint" ? "#ffe066" : "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.hover.x, this.hover.y, (this.radius + 0.5) * s, 0, 7);
      ctx.stroke();
    }
  }
}
