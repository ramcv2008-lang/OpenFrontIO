import type { GameStartInfo } from "@openfront/engine-api/Schemas";
import { EventBus } from "@openfront/shared/EventBus";
import type { ServerMessage } from "@openfront/shared/WireSchemas";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/client/Auth", () => ({
  getAuthHeader: vi.fn(async () => "Bearer test-jwt"),
  getPersistentID: vi.fn(() => "123e4567-e89b-12d3-a456-426614174000"),
}));

vi.mock("../../src/client/Api", () => ({
  getApiBase: vi.fn(() => "https://api.test"),
}));

vi.mock("src/client/ClientEnv", () => ({
  ClientEnv: {
    turnIntervalMs: vi.fn(() => 100),
    gitCommit: vi.fn(() => "DEV"),
  },
}));

import { LocalServer } from "../../src/client/LocalServer";

const CLIENT_ID = "abCD1234";

function makeGameStartInfo(): GameStartInfo {
  return {
    gameID: "gameID12",
    lobbyCreatedAt: 1000,
    config: {
      gameMap: "Africa",
      difficulty: "Medium",
      donateGold: false,
      donateTroops: false,
      gameType: "Singleplayer",
      gameMode: "Free For All",
      gameMapSize: "Normal",
      nations: "default",
      bots: 400,
      infiniteGold: false,
      infiniteTroops: false,
      instantBuild: false,
      randomSpawn: false,
    },
    players: [
      {
        clientID: CLIENT_ID,
        username: "TestUser",
        clanTag: null,
      },
    ],
  } as GameStartInfo;
}

describe("LocalServer map edits while paused", () => {
  let server: LocalServer;

  afterEach(() => {
    clearInterval((server as any).turnCheckInterval);
    vi.useRealTimers();
  });

  it("runs a map edit in a turn of its own and stays paused", () => {
    vi.useFakeTimers();
    server = new LocalServer(
      {
        gameID: "gameID12",
        playerName: "TestUser",
        playerClanTag: null,
        gameStartInfo: makeGameStartInfo(),
      } as any,
      false,
      new EventBus(),
    );
    const turns: string[][] = [];
    server.updateCallback(
      () => {},
      (msg: ServerMessage) => {
        if (msg.type === "turn") {
          turns.push(msg.turn.intents.map((i) => i.type));
          server.turnComplete();
        }
      },
    );
    server.start();
    server.onMessage({
      type: "intent",
      intent: { type: "toggle_pause", paused: true },
    } as any);
    vi.advanceTimersByTime(1000);
    turns.length = 0;

    server.onMessage({
      type: "intent",
      intent: { type: "terraform", tiles: [1], terrain: "water" },
    } as any);
    // A plain intent is still dropped while paused.
    server.onMessage({
      type: "intent",
      intent: { type: "embargo_all", action: "start" },
    } as any);
    vi.advanceTimersByTime(1000);
    expect(turns).toEqual([["terraform"]]);
  });
});
