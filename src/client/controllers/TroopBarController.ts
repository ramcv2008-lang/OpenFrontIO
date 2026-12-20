import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { renderTroops } from "@openfront/engine-lib/Format";
import { Controller } from "../Controller";
import { translateText } from "../Utils";
import { GameView } from "../view/GameView";

const GREEN = "#22c55e";
const BLUE = "#3b82f6";
const RED = "#ef4444";

/** Troops split three ways: in bases, free, and out fighting. */
export interface TroopSplit {
  bases: number;
  free: number;
  fighting: number;
}

/** The bar's three parts as shares of the whole, in percent. */
export function troopShares(split: TroopSplit): TroopSplit {
  const total = split.bases + split.free + split.fighting;
  if (total <= 0) return { bases: 0, free: 0, fighting: 0 };
  return {
    bases: (100 * split.bases) / total,
    free: (100 * split.free) / total,
    fighting: (100 * split.fighting) / total,
  };
}

/**
 * A tall bar on the left showing all of the player's troops: green in
 * military bases, blue free to use, red out in attacks and boats.
 */
export class TroopBarController implements Controller {
  private root: HTMLDivElement | null = null;
  private parts: Record<keyof TroopSplit, HTMLDivElement> | null = null;
  private label: HTMLDivElement | null = null;
  private lastText = "";

  constructor(private game: GameView) {}

  dispose() {
    this.root?.remove();
    this.root = null;
  }

  tick() {
    const me = this.game.myPlayer();
    if (!me || !me.isAlive() || this.game.inSpawnPhase()) {
      if (this.root) this.root.style.display = "none";
      return;
    }
    const split: TroopSplit = { bases: 0, free: me.troops(), fighting: 0 };
    for (const base of me.units(UnitType.MilitaryBase)) {
      split.bases += base.troops();
    }
    for (const attack of me.outgoingAttacks()) split.fighting += attack.troops;
    for (const boat of me.units(UnitType.TransportShip)) {
      split.fighting += boat.troops();
    }
    this.draw(split);
  }

  private build() {
    const root = document.createElement("div");
    root.dataset.garrisonBar = "";
    root.style.cssText =
      "position:fixed;left:8px;top:50%;transform:translateY(-50%);" +
      "z-index:900;display:flex;flex-direction:column;align-items:center;" +
      "gap:4px;pointer-events:auto;font:12px sans-serif;color:#fff;";
    const bar = document.createElement("div");
    bar.style.cssText =
      "width:16px;height:220px;border-radius:8px;overflow:hidden;" +
      "background:rgba(0,0,0,0.5);border:1px solid rgba(255,255,255,0.4);" +
      "display:flex;flex-direction:column-reverse;";
    const part = (color: string, id: string) => {
      const el = document.createElement("div");
      el.dataset.part = id;
      el.style.cssText = `background:${color};width:100%;height:0%;transition:height 0.3s;`;
      bar.appendChild(el);
      return el;
    };
    // Bottom to top: bases, free, fighting.
    this.parts = {
      bases: part(GREEN, "bases"),
      free: part(BLUE, "free"),
      fighting: part(RED, "fighting"),
    };
    const label = document.createElement("div");
    label.style.cssText =
      "background:rgba(0,0,0,0.6);padding:2px 4px;border-radius:4px;" +
      "text-align:center;line-height:1.3;white-space:nowrap;";
    root.append(bar, label);
    document.body.appendChild(root);
    this.root = root;
    this.label = label;
  }

  private draw(split: TroopSplit) {
    if (this.root === null) this.build();
    this.root!.style.display = "flex";
    const shares = troopShares(split);
    for (const key of ["bases", "free", "fighting"] as const) {
      this.parts![key].style.height = `${shares[key]}%`;
    }
    const line = (color: string, key: string, troops: number) =>
      `<span style="color:${color}">■</span> ${translateText(key)} ${renderTroops(troops)}`;
    const text = [
      line(GREEN, "troop_bar.bases", split.bases),
      line(BLUE, "troop_bar.free", split.free),
      line(RED, "troop_bar.fighting", split.fighting),
    ].join("<br>");
    if (text !== this.lastText) {
      this.lastText = text;
      this.label!.innerHTML = text;
    }
    this.root!.title = translateText("troop_bar.title");
  }
}
