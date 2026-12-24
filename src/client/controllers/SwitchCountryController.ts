import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { TransformHandler } from "../TransformHandler";
import { SendSwitchCountryIntentEvent } from "../Transport";
import { translateText } from "../Utils";
import { GameView, PlayerView } from "../view";
import {
  createToolPanel,
  MapEditOverlay,
  markChosen,
  toolButton,
} from "./MapEditOverlay";

/** Opens creative mode's "play as another country" tool. */
export class StartSwitchCountryEvent implements GameEvent {}

/**
 * Click any country on the map to take it over. The country you leave goes
 * back to the computer; the one you first played turns defensive.
 */
export class SwitchCountryController implements Controller {
  private moving = false;
  private overlay: MapEditOverlay;
  private panel: HTMLDivElement | null = null;

  constructor(
    private game: GameView,
    private eventBus: EventBus,
    transformHandler: TransformHandler,
  ) {
    this.overlay = new MapEditOverlay(eventBus, transformHandler, {
      down: (x, y) => this.pick(x, y),
      drag: () => {},
      up: () => {},
      draw: (ctx) => this.draw(ctx),
    });
  }

  init() {
    this.eventBus.on(StartSwitchCountryEvent, () => this.show());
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
      <div style="font-weight:700;margin-bottom:8px">${translateText("switch_country.title")}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${toolButton("pick", translateText("switch_country.pick"))}
        ${toolButton("move", translateText("secession.move_map"))}
      </div>
      <div style="margin-top:6px;color:#94a3b8;font-size:12px;max-width:320px">${translateText("switch_country.hint")}</div>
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
      this.overlay.setPassThrough(this.moving);
      markChosen(panel, ["pick", "move"], id);
    });
    document.body.appendChild(panel);
    this.panel = panel;
    markChosen(panel, ["pick", "move"], "pick");
  }

  private close() {
    this.overlay.close();
    this.panel?.remove();
    this.panel = null;
    this.moving = false;
  }

  /** The country under the pointer that can be taken over, if any. */
  private countryAt(x: number, y: number): PlayerView | null {
    const c = this.overlay.toWorld(x, y);
    if (!this.game.isValidCoord(c.x, c.y)) return null;
    const owner = this.game.owner(this.game.ref(c.x, c.y));
    if (!owner.isPlayer()) return null;
    const player = owner as PlayerView;
    if (player === this.game.myPlayer() || !player.isAlive()) return null;
    return player;
  }

  private pick(x: number, y: number) {
    const country = this.countryAt(x, y);
    const where = this.panel?.querySelector('[data-id="where"]');
    if (country === null) {
      if (where) where.textContent = translateText("switch_country.none");
      return;
    }
    this.eventBus.emit(new SendSwitchCountryIntentEvent(country.id()));
    if (where) {
      where.textContent = translateText("switch_country.done", {
        name: country.displayName(),
      });
    }
  }

  private draw(ctx: CanvasRenderingContext2D) {
    const hover = this.overlay.hover;
    if (hover === null || this.moving) return;
    const country = this.countryAt(hover.x, hover.y);
    if (country === null) return;
    ctx.font = "bold 14px sans-serif";
    ctx.fillStyle = "#fde68a";
    ctx.strokeStyle = "rgba(0,0,0,0.8)";
    ctx.lineWidth = 3;
    const text = translateText("switch_country.play_as", {
      name: country.displayName(),
    });
    ctx.strokeText(text, hover.x + 12, hover.y - 10);
    ctx.fillText(text, hover.x + 12, hover.y - 10);
  }
}
