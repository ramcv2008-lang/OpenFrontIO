import {
  ClientID,
  GameID,
  StampedIntent,
  Turn,
} from "@openfront/engine-api/Schemas";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { simpleHash } from "@openfront/engine-lib/Util";
import { Execution, Game } from "../game/Game";
import { AllianceExtensionExecution } from "./alliance/AllianceExtensionExecution";
import { AllianceRejectExecution } from "./alliance/AllianceRejectExecution";
import { AllianceRequestExecution } from "./alliance/AllianceRequestExecution";
import { BreakAllianceExecution } from "./alliance/BreakAllianceExecution";
import { AttackExecution } from "./AttackExecution";
import { BoatRetreatExecution } from "./BoatRetreatExecution";
import { ClearStructuresExecution } from "./ClearStructuresExecution";
import { ConstructionExecution } from "./ConstructionExecution";
import { CreativeBuildExecution } from "./CreativeBuildExecution";
import {
  EditCountryExecution,
  ForceRelationExecution,
  PaintOwnerExecution,
  SpawnCountryExecution,
} from "./CreativeCountryExecution";
import { CrowdControlExecution } from "./CrowdControlExecution";
import { DeleteUnitExecution } from "./DeleteUnitExecution";
import { DonateGoldExecution } from "./DonateGoldExecution";
import { DonateTroopsExecution } from "./DonateTroopExecution";
import { EmbargoAllExecution } from "./EmbargoAllExecution";
import { EmbargoExecution } from "./EmbargoExecution";
import { EmojiExecution } from "./EmojiExecution";
import { MarkDisconnectedExecution } from "./MarkDisconnectedExecution";
import { MoveWarshipExecution } from "./MoveWarshipExecution";
import { NationExecution } from "./NationExecution";
import { NoOpExecution } from "./NoOpExecution";
import { PauseExecution } from "./PauseExecution";
import { MakePuppetExecution, ReleasePuppetExecution } from "./PuppetExecution";
import { QuickChatExecution } from "./QuickChatExecution";
import { RequestAidExecution } from "./RequestAidExecution";
import { RetreatExecution } from "./RetreatExecution";
import {
  AutoSecessionExecution,
  SecessionExecution,
} from "./SecessionExecution";
import { SpawnExecution } from "./SpawnExecution";
import { SwitchCountryExecution } from "./SwitchCountryExecution";
import { TargetPlayerExecution } from "./TargetPlayerExecution";
import { TerraformExecution } from "./TerraformExecution";
import { TransportShipExecution } from "./TransportShipExecution";
import { TribeSpawner } from "./TribeSpawner";
import { UpgradeStructureExecution } from "./UpgradeStructureExecution";
import { PlayerSpawner } from "./utils/PlayerSpawner";

export class Executor {
  // private random = new PseudoRandom(999)
  private random: PseudoRandom;

  constructor(
    private mg: Game,
    private gameID_: GameID,
    private clientID: ClientID | undefined,
    // Purchased bot tribe names drawn for this game (GameStartInfo.tribes).
    private purchasedTribeNames: string[] = [],
  ) {
    // Add one to avoid id collisions with tribes.
    this.random = new PseudoRandom(simpleHash(gameID_) + 1);
  }

  gameID(): GameID {
    return this.gameID_;
  }

  createExecs(turn: Turn): Execution[] {
    return turn.intents.map((i) => this.createExec(i));
  }

  createExec(intent: StampedIntent): Execution {
    const player = this.mg.playerByClientID(intent.clientID);
    if (!player) {
      console.warn(`player with clientID ${intent.clientID} not found`);
      return new NoOpExecution();
    }

    // create execution
    switch (intent.type) {
      case "attack": {
        return new AttackExecution(
          intent.troops,
          player,
          intent.targetID,
          null,
          true,
          intent.path !== undefined && intent.pathWidth !== undefined
            ? { path: intent.path, width: intent.pathWidth }
            : null,
        );
      }
      case "cancel_attack":
        return new RetreatExecution(player, intent.attackID);
      case "cancel_boat":
        return new BoatRetreatExecution(player, intent.unitID);
      case "move_warship":
        return new MoveWarshipExecution(player, intent.unitIds, intent.tile);
      case "spawn":
        // fromIntent: this one came off the wire, so it is subject to the
        // spawn-phase gate that internal spawns are not.
        return new SpawnExecution(
          this.gameID_,
          player.info(),
          intent.tile,
          true,
        );
      case "boat":
        return new TransportShipExecution(player, intent.dst, intent.troops);
      case "allianceRequest":
        return new AllianceRequestExecution(player, intent.recipient);
      case "allianceReject":
        return new AllianceRejectExecution(intent.requestor, player);
      case "breakAlliance":
        return new BreakAllianceExecution(player, intent.recipient);
      case "targetPlayer":
        return new TargetPlayerExecution(player, intent.target);
      case "emoji":
        return new EmojiExecution(player, intent.recipient, intent.emoji);
      case "donate_troops":
        return new DonateTroopsExecution(
          player,
          intent.recipient,
          intent.troops,
        );
      case "donate_gold":
        return new DonateGoldExecution(player, intent.recipient, intent.gold);
      case "embargo":
        return new EmbargoExecution(player, intent.targetID, intent.action);
      case "embargo_all":
        return new EmbargoAllExecution(player, intent.action);
      case "secede":
        return new SecessionExecution(
          this.gameID_,
          player,
          intent.parent,
          intent.tiles,
          intent.name ?? "",
          intent.acrossBorders ?? false,
        );
      case "creative_build":
        return new CreativeBuildExecution(player, intent.unit, intent.tile);
      case "switch_country":
        return new SwitchCountryExecution(
          player,
          intent.targetID,
          this.gameID_,
        );
      case "request_aid":
        return new RequestAidExecution(player, intent.targetID, intent.kind);
      case "make_puppet":
        return new MakePuppetExecution(player, intent.targetID);
      case "release_puppet":
        return new ReleasePuppetExecution(player, intent.targetID);
      case "edit_country":
        return new EditCountryExecution(
          player,
          intent.targetID,
          intent.name,
          intent.color,
        );
      case "paint_owner":
        return new PaintOwnerExecution(player, intent.tiles, intent.ownerID);
      case "spawn_country":
        return new SpawnCountryExecution(
          this.gameID_,
          player,
          intent.tile,
          intent.name,
        );
      case "force_relation":
        return new ForceRelationExecution(
          player,
          intent.aID,
          intent.bID,
          intent.mode,
        );
      case "clear_structures":
        return new ClearStructuresExecution(player, intent.outline);
      case "terraform":
        return new TerraformExecution(player, intent.tiles, intent.terrain);
      case "build_unit":
        return new ConstructionExecution(
          player,
          intent.unit,
          intent.tile,
          intent.rocketDirectionUp,
          intent.amount,
          intent.allowBetrayal,
        );
      case "allianceExtension": {
        return new AllianceExtensionExecution(player, intent.recipient);
      }

      case "upgrade_structure":
        return new UpgradeStructureExecution(
          player,
          intent.unitId,
          intent.amount,
        );
      case "delete_unit":
        return new DeleteUnitExecution(player, intent.unitId);
      case "quick_chat":
        return new QuickChatExecution(
          player,
          intent.recipient,
          intent.quickChatKey,
          intent.target,
        );
      case "mark_disconnected":
        return new MarkDisconnectedExecution(player, intent.isDisconnected);
      case "toggle_pause":
        return new PauseExecution(player, intent.paused);
      case "crowd_control":
        return new CrowdControlExecution(
          this.gameID_,
          player,
          intent.effect,
          intent.seed,
          intent.durationSec,
          intent.stop === true,
        );
      default:
        throw new Error(`intent type ${intent} not found`);
    }
  }

  spawnTribes(numTribes: number): SpawnExecution[] {
    const nationCells = this.mg
      .nations()
      .map((n) => n.spawnCell)
      .filter((c): c is NonNullable<typeof c> => c !== undefined);
    return new TribeSpawner(this.mg, this.gameID_, nationCells).spawnTribes(
      numTribes,
      this.purchasedTribeNames,
    );
  }

  spawnPlayers(): SpawnExecution[] {
    return new PlayerSpawner(this.mg, this.gameID_).spawnPlayers();
  }

  nationExecutions(): Execution[] {
    const execs: Execution[] = [];
    for (const nation of this.mg.nations()) {
      execs.push(new NationExecution(this.gameID_, nation));
    }
    return execs;
  }

  /** Splits the largest nations now and then, when the game asks for it. */
  autoSecessionExecutions(): Execution[] {
    const mode = this.mg.config().gameConfig().secessionMode;
    if (mode !== "auto" && mode !== "both") return [];
    return [
      new AutoSecessionExecution(
        this.gameID_,
        new PseudoRandom(simpleHash(this.gameID_) + 4547),
      ),
    ];
  }
}
