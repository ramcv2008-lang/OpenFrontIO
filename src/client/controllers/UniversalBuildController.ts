import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendCreativeBuildIntentEvent } from "../Transport";
import { translateText } from "../Utils";
import { GameView, PlayerView } from "../view";
import {
  createToolPanel,
  MapEditOverlay,
  markChosen,
  toolButton,
} from "./MapEditOverlay";

/** Opens creative mode's "build anywhere" tool. */
export class StartUniversalBuildEvent implements GameEvent {}

// The buildings it places, with their en.json names.
export const UNIVERSAL_BUILDINGS: { type: UnitType; label: string }[] = [
  { type: UnitType.City, label: "unit_type.city" },
  { type: UnitType.Port, label: "unit_type.port" },
  { type: UnitType.Factory, label: "unit_type.factory" },
  { type: UnitType.DefensePost, label: "unit_type.defense_post" },
  { type: UnitType.MilitaryBase, label: "unit_type.military_base" },
  { type: UnitType.SAMLauncher, label: "unit_type.sam_launcher" },
  { type: UnitType.MissileSilo, label: "unit_type.missile_silo" },
];

/**
 * Creative mode's universal building: each click puts the chosen building
 * on the land under the pointer, in any country. The building belongs to
 * the country that owns the land. The game is paused meanwhile.
 */
export class UniversalBuildController implements Controller {
  private choice: UnitType = UnitType.City;
  private moving = false;
  private overlay: MapEditOverlay;
  private panel: HTMLDivElement | null = null;

  constructor(
    private game: GameView,
    private eventBus: EventBus,
    transformHandler: TransformHandler,
  ) {
    this.overlay = new MapEditOverlay(eventBus, transformHandler, {
      down: (x, y) => this.place(x, y),
      drag: () => {},
      up: () => {},
      draw: (ctx) => this.draw(ctx),
    });
  }

  init() {
    this.eventBus.on(StartUniversalBuildEvent, () => this.show());
    this.eventBus.on(CloseViewEvent, () => this.close());
  }

  dispose() {
    this.close();
  }

  private show() {
    this.close();
    this.overlay.open();
    const panel = createToolPanel();
    const ids = [...UNIVERSAL_BUILDINGS.map((b) => b.type), "move"];
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">${translateText("universal_build.title")}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${UNIVERSAL_BUILDINGS.map((b) => toolButton(b.type, translateText(b.label))).join("")}
        ${toolButton("move", translateText("secession.move_map"))}
      </div>
      <div style="margin-top:6px;color:#94a3b8;font-size:12px">${translateText("universal_build.hint")}</div>
      <div data-id="where" style="margin-top:6px;color:#cbd5e1;min-height:18px"></div>
      <div style="display:flex;gap:6px;margin-top:8px">
        ${toolButton("done", translateText("terraform.done"))}
      </div>`;
    panel.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      if (id === undefined) return;
      if (id === "done") {
        this.close();
        return;
      }
      this.moving = id === "move";
      if (!this.moving) this.choice = id as UnitType;
      this.overlay.setPassThrough(this.moving);
      markChosen(panel, ids, id);
    });
    document.body.appendChild(panel);
    this.panel = panel;
    markChosen(panel, ids, this.choice);
  }

  private close() {
    this.overlay.close();
    this.panel?.remove();
    this.panel = null;
    this.moving = false;
  }

  private ownerAt(x: number, y: number): PlayerView | null {
    const c = this.overlay.toWorld(x, y);
    if (!this.game.isValidCoord(c.x, c.y)) return null;
    const t = this.game.ref(c.x, c.y);
    if (!this.game.isLand(t)) return null;
    const owner = this.game.owner(t);
    return owner.isPlayer() ? (owner as PlayerView) : null;
  }

  private place(x: number, y: number) {
    const c = this.overlay.toWorld(x, y);
    if (!this.game.isValidCoord(c.x, c.y)) return;
    const owner = this.ownerAt(x, y);
    const where = this.panel?.querySelector('[data-id="where"]');
    if (owner === null) {
      if (where) where.textContent = translateText("universal_build.no_owner");
      return;
    }
    this.eventBus.emit(
      new SendCreativeBuildIntentEvent(this.choice, this.game.ref(c.x, c.y)),
    );
    if (where) {
      where.textContent = translateText("universal_build.placed", {
        name: owner.displayName(),
      });
    }
  }

  private draw(ctx: CanvasRenderingContext2D) {
    const hover = this.overlay.hover;
    if (hover === null || this.moving) return;
    const c = this.overlay.toWorld(hover.x, hover.y);
    const owner = this.ownerAt(hover.x, hover.y);
    ctx.fillStyle =
      owner === null ? "rgba(239, 68, 68, 0.6)" : "rgba(251, 191, 36, 0.7)";
    const s = Math.max(4, this.overlay.scale());
    const p = this.overlay.toScreen(c.x, c.y);
    ctx.fillRect(p.x, p.y, s, s);
    if (owner !== null) {
      ctx.font = "13px sans-serif";
      ctx.fillStyle = "#fff";
      ctx.fillText(owner.displayName(), hover.x + 12, hover.y - 10);
    }
  }
}
