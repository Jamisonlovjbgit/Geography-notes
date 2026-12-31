import { describe, expect, it } from "vitest";
import { backendHttpUrl, backendSocketUrl } from "../../client/src/core/backend.ts";

describe("backend URLs", () => {
  it("uses the configured HTTPS server for Android HTTP and WebSocket endpoints", () => {
    const server = "https://game.example.com";
    expect(backendHttpUrl("/config.json", server, "https://localhost")).toBe("https://game.example.com/config.json");
    expect(backendSocketUrl("/play", server, "https://localhost")).toBe("wss://game.example.com/play");
    expect(backendSocketUrl("/hub", server, "https://localhost")).toBe("wss://game.example.com/hub");
  });

  it("keeps an unconfigured web build on its existing origin", () => {
    expect(backendHttpUrl("/config.json", null, "http://localhost:3000")).toBe("http://localhost:3000/config.json");
    expect(backendSocketUrl("/play", null, "http://localhost:3000")).toBe("ws://localhost:3000/play");
  });
});
