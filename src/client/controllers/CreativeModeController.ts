import { GameType } from "@openfront/engine-api/game/GameTypes";
import { EventBus, GameEvent } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { CloseViewEvent } from "../InputHandler";
import { translateText } from "../Utils";
import { GameView } from "../view/GameView";
import { StartClearStructuresEvent } from "./ClearStructuresController";
import { StartCountryToolEvent } from "./CountryToolsController";
import { StartSecessionPaintEvent } from "./SecessionPaintController";
import { StartSwitchCountryEvent } from "./SwitchCountryController";
import { StartTerraformEvent } from "./TerraformController";
import { StartUniversalBuildEvent } from "./UniversalBuildController";

/** Creative mode was turned on or off (from the button under pause). */
export class CreativeModeEvent implements GameEvent {
  constructor(public readonly on: boolean) {}
}

const TOOLS: {
  id: string;
  label: string;
  start: () => GameEvent;
  singleplayerOnly?: boolean;
}[] = [
  {
    id: "terraform",
    label: "terraform.menu",
    start: () => new StartTerraformEvent(null),
  },
  {
    id: "secede",
    label: "secession.menu",
    start: () => new StartSecessionPaintEvent(null),
  },
  {
    id: "clear",
    label: "clear_structures.menu",
    start: () => new StartClearStructuresEvent(),
  },
  {
    id: "build",
    label: "universal_build.menu",
    start: () => new StartUniversalBuildEvent(),
  },
  {
    id: "spawn",
    label: "country_tools.spawn_menu",
    start: () => new StartCountryToolEvent("spawn"),
  },
  {
    id: "paint_owner",
    label: "country_tools.paint_menu",
    start: () => new StartCountryToolEvent("paint"),
  },
  {
    id: "edit_country",
    label: "country_tools.edit_menu",
    start: () => new StartCountryToolEvent("edit"),
  },
  {
    id: "relation",
    label: "country_tools.relation_menu",
    start: () => new StartCountryToolEvent("relation"),
  },
  {
    id: "switch",
    label: "switch_country.menu",
    start: () => new StartSwitchCountryEvent(),
    singleplayerOnly: true,
  },
];

/**
 * The creative mode bar: the map tools in one place. The sidebar's button
 * turns creative mode on and off and pauses the game meanwhile.
 */
export class CreativeModeController implements Controller {
  private bar: HTMLDivElement | null = null;

  constructor(
    private eventBus: EventBus,
    private game: GameView,
  ) {}

  private tools() {
    const solo =
      this.game.config().gameConfig().gameType === GameType.Singleplayer;
    return TOOLS.filter((t) => solo || !t.singleplayerOnly);
  }

  init() {
    this.eventBus.on(CreativeModeEvent, (e) => {
      if (e.on) this.show();
      else this.hide();
    });
  }

  dispose() {
    this.hide();
  }

  private show() {
    if (this.bar !== null) return;
    const bar = document.createElement("div");
    bar.dataset.creativeBar = "";
    bar.style.cssText =
      "position:fixed;right:8px;top:50%;transform:translateY(-50%);z-index:1500;" +
      "display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:10px;" +
      "background:rgba(17,24,39,.94);box-shadow:0 6px 20px rgba(0,0,0,.5);font:14px sans-serif;color:#fff";
    bar.innerHTML = `
      <div style="font-weight:700;text-align:center">${translateText("creative.title")}</div>
      ${this.tools()
        .map(
          (t) =>
            `<button data-id="${t.id}" style="min-height:38px;padding:4px 12px;border-radius:6px;border:1px solid #b45309;background:#1f2937;color:#fff;cursor:pointer;text-align:left">${translateText(t.label)}</button>`,
        )
        .join("")}
      <div style="color:#94a3b8;font-size:11px;max-width:150px">${translateText("creative.paused_note")}</div>`;
    bar.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
      const tool = this.tools().find((t) => t.id === id);
      if (tool === undefined) return;
      // One tool at a time.
      this.eventBus.emit(new CloseViewEvent());
      this.eventBus.emit(tool.start());
    });
    document.body.appendChild(bar);
    this.bar = bar;
  }

  private hide() {
    if (this.bar === null) return;
    this.bar.remove();
    this.bar = null;
    this.eventBus.emit(new CloseViewEvent());
  }
}
