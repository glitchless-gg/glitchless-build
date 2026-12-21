import { describe, expect, it } from "vite-plus/test";
import type { McpGatewayServers, McpServerConfig } from "@t3tools/contracts";
import {
  buildAuthorizationRequest,
  buildClient,
  buildRedirect,
  buildScopes,
  buildSignInMethod,
  gameOAuth,
  gameProviders,
  gameServer,
  initialBuildSettings,
  localEditorServer,
  localEditorTools,
} from "@t3tools/shared/glitchless";
import { gameLookBrief } from "@t3tools/shared/glitchlessLook";
import { gameRequests, requestsPlayerReports } from "../games/gameRequests";
import {
  connectionFor,
  editorForEngine,
  gameEditorEngine,
  missingEditor,
  requestedEditorTools,
  requestedProviders,
} from "./connections";

describe("editor suggestions", () => {
  const [roblox, unreal, unity, godot, blender, aseprite] = localEditorTools;
  it("uses the current engine, with a starter or project fallback", () => {
    for (const tool of [roblox, unreal, unity, godot]) {
      expect(requestedEditorTools("", tool.engineKey)).toEqual([tool]);
      expect(editorForEngine(tool.name)).toBe(tool);
      expect(gameEditorEngine({ starter: { engine: tool.engineKey } })).toBe(tool.engineKey);
    }
    expect(gameEditorEngine({ starter: { engine: "undecided" }, project: "roblox" })).toBe(
      "roblox",
    );
    const changed = gameEditorEngine({ starter: { engine: "roblox" }, preferredEngine: "Browser" });
    expect(requestedEditorTools("", changed)).toEqual([]);
  });
  it("keeps ordinary web game prompts quiet and understands explicit local tool names", () => {
    for (const engine of [undefined, "browser", "Three.js", "threejs", "custom", "undecided"]) {
      expect(requestedEditorTools("Use WebGL to make this Roblox-style game", engine)).toEqual([]);
      expect(requestedEditorTools("", engine)).toEqual([]);
    }
    for (const [name, tool] of [
      ["Roblox Studio", roblox],
      ["Unreal Engine", unreal],
      ["UE5", unreal],
      ["Unity Editor", unity],
      ["Godot", godot],
      ["Blender", blender],
      ["ASEPRITE", aseprite],
    ] as const)
      expect(requestedEditorTools("Open " + name + " please", "threejs")).toEqual([tool]);
    expect(
      requestedEditorTools("Rig in Blender, then animate in Aseprite. Blender first.", "unity"),
    ).toEqual([blender, aseprite]);
  });
  it("shows the first missing editor and skips existing custom servers or active connections", () => {
    const studio = localEditorServer(roblox, "darwin");
    const config = localEditorServer(unity, "linux");
    if (!studio || !config) throw new Error("Missing preset");
    expect(missingEditor([roblox], "darwin", { [roblox.id]: studio }, null)).toBeUndefined();
    expect(
      missingEditor([roblox], "darwin", { [roblox.id]: { ...studio, enabled: false } }, null),
    ).toBe(roblox);
    expect(missingEditor([blender, aseprite], "linux", { [blender.id]: studio }, null)).toBe(
      aseprite,
    );
    expect(missingEditor([unity], "linux", { [unity.id]: studio }, null)).toBeUndefined();
    expect(
      missingEditor(
        [unity],
        "linux",
        { [unity.id]: config },
        { enabled: true, servers: [{ name: unity.id, summary: unity.url, signIn: "unreachable" }] },
      ),
    ).toBe(unity);
  });
});

describe("Build game tools", () => {
  it("discloses access to player reports before sending the feedback draft", () => {
    expect(requestsPlayerReports(gameRequests.feedback)).toBe(true);
    expect(requestsPlayerReports("Read last week's Player Bug Reports")).toBe(true);
    expect(requestsPlayerReports("List glitchless_bug_reports")).toBe(true);
    expect(requestsPlayerReports(gameRequests.playtest)).toBe(false);
    expect(requestsPlayerReports(gameRequests.first)).toBe(false);
    expect(requestsPlayerReports(gameRequests.players)).toBe(false);
  });
  const [cloud, suno, eleven] = gameProviders;
  const signedIn: McpGatewayServers = {
    enabled: true,
    servers: [{ name: suno.id, signIn: "signed-in", summary: suno.url }],
  };
  it("separates local game and art tools from Glitchless Cloud requests", () => {
    for (const prompt of [
      gameLookBrief({ focus: "both", format: "image", notes: "Sunrise" }),
      gameRequests.first,
      gameRequests.playtest,
      gameRequests.localLag,
      gameRequests.board,
      "Use Glitchless UI to plan a HUD",
      "Try a glitchless-look theme with Glitchless Build",
    ])
      expect(requestedProviders(prompt)).toEqual([]);
    for (const prompt of [
      gameRequests.setup,
      gameRequests.players,
      gameRequests.feedback,
      gameRequests.performance,
    ])
      expect(requestedProviders(prompt)).toEqual([cloud]);
  });
  it("offers relevant optional tools while respecting requests for existing assets", () => {
    for (const [request, ids] of [
      ["Add orchestral music", ["suno"]],
      ["Narration and sound effects", ["elevenlabs"]],
      ["Draw concept art", ["fal"]],
      ["Make 3D models", ["tripo", "meshy"]],
      ["Make a 3D platformer", ["tripo", "meshy"]],
      ["Make a 3D platformer with motion capture", ["tripo", "meshy", "uthana"]],
      ["Animate my 3D character from a video", ["uthana"]],
      ["Add motion capture", ["uthana"]],
      ["Retarget the walk cycle to our hero", ["uthana"]],
      ["Auto-rig the knight", ["uthana"]],
      ["Animate the menu buttons", []],
      ["Use existing character animations", []],
      ["Offline 3D platformer", []],
      ["A 3D platformer using tripIO and 11 labs", ["elevenlabs", "tripo"]],
      ["No music", []],
      ["Use existing voice assets", []],
      ["Make a game", []],
    ] as const)
      expect(requestedProviders(request, true).map((x) => x.id)).toEqual(ids);
  });
  it("includes local and hosted Glitchless without enrolling creative accounts", () => {
    const settings = initialBuildSettings();
    expect(settings.defaultRuntimeMode).toBe("auto");
    expect(settings.mcpGatewayEnabled).toBe(true);
    expect(Object.keys(settings.mcpServers)).toEqual([
      "glitchless",
      "glitchless-local",
      "glitchless-ui",
    ]);
    expect(connectionFor(cloud, settings.mcpServers, null).state).toBe("pending");
    expect(connectionFor(suno, settings.mcpServers, signedIn).state).toBe("available");
  });
  it("keeps matching user servers and stale sign-ins separate from an approved connection", () => {
    const saved = gameServer(suno);
    const custom: McpServerConfig = {
      enabled: true,
      transport: { type: "http", url: "https://example.org/mcp", headers: [] },
    };
    expect(connectionFor(suno, { suno: custom }, signedIn).state).toBe("custom");
    expect(connectionFor(suno, { suno: saved }, null).state).toBe("pending");
    expect(connectionFor(suno, { suno: saved }, signedIn).state).toBe("signed-in");
    expect(connectionFor(suno, { suno: { ...saved, enabled: false } }, signedIn).state).toBe("off");
    expect(connectionFor(suno, { audio: saved }, signedIn)).toEqual({
      key: "audio",
      state: "pending",
    });
    expect(connectionFor(suno, { suno: saved }, { ...signedIn, enabled: false }).state).toBe(
      "pending",
    );
  });
  it("requests every advertised creative MCP scope, with custom and Cloud limits intact", () => {
    const config = gameServer(eleven);
    expect(config.transport).toMatchObject({ type: "http", oauth: buildClient });
    expect(connectionFor(eleven, { elevenlabs: config }, null).state).toBe("pending");
    const scopes = [
      "convai_read",
      "convai_write",
      "text_to_speech",
      "speech_history_read",
      "flows",
      "image_video_generation",
      "voice_generation",
      "ads_read",
      "ads_write",
      "user_read",
      "pronunciation_dictionaries_read",
      "pronunciation_dictionaries_write",
      "webhooks_write",
    ];
    expect(buildScopes(eleven.url, scopes, buildClient.clientId)).toEqual(scopes);
    expect(
      buildScopes(eleven.url, ["flows", "flows", "", "future:tool", "bad scope", "x\ny"]),
    ).toEqual(["flows", "future:tool"]);
    expect(buildScopes(eleven.url, scopes, "another-client")).toEqual([
      "text_to_speech",
      "speech_history_read",
      "voice_generation",
      "user_read",
    ]);
    expect(buildScopes(cloud.url, ["read", "dashboard", "manage", "delete_games"])).toEqual([
      "read",
      "dashboard",
      "manage",
    ]);
    for (const provider of gameProviders.filter((entry) => entry.id !== "glitchless")) {
      const client =
        "registration" in gameOAuth[provider.id] ? "test-registration" : buildClient.clientId;
      expect(
        buildScopes(
          provider.url,
          ["library:read", "library:read", "new:tool", "", "extra invalid", "offline_access"],
          client,
        ),
      ).toEqual(["library:read", "new:tool", "offline_access"]);
      expect(buildScopes(provider.url, [], client)).toEqual([]);
    }
    expect(buildScopes("https://example.org", ["other"])).toEqual(["other"]);
  });
  it("never silently switches a domain sign-in to anonymous registration", () => {
    for (const provider of gameProviders) {
      const expected = gameOAuth[provider.id];
      const dynamic = "registration" in expected;
      expect(dynamic).toBe(provider.id === "tripo" || provider.id === "uthana");
      const discovery = {
        issuer: new URL(expected.issuer).href,
        authorizationEndpoint: expected.page,
        tokenEndpoint: expected.token,
        registrationEndpoint: dynamic ? expected.registration : "https://other.example/register",
        supportsClientDocument: !dynamic,
      };
      expect(buildSignInMethod(provider, discovery)).toBe(dynamic ? "register" : "document");
      for (const field of ["issuer", "authorizationEndpoint", "tokenEndpoint"]) {
        expect(
          buildSignInMethod(provider, { ...discovery, [field]: "https://other.example" }),
        ).toBeNull();
      }
      expect(
        buildSignInMethod(provider, {
          ...discovery,
          ...(dynamic
            ? { registrationEndpoint: "https://other.example" }
            : { supportsClientDocument: false }),
        }),
      ).toBeNull();
      const page = new URL(expected.page);
      page.search = new URLSearchParams({
        state: "s".repeat(22),
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: "x".repeat(43),
        client_id: dynamic ? "unique-registration" : buildClient.clientId,
        resource: provider.url,
        redirect_uri: buildRedirect,
      }).toString();
      expect(buildAuthorizationRequest(page.href)?.provider.id).toBe(provider.id);
      if (!dynamic) {
        page.searchParams.set("client_id", "unrelated");
        expect(buildAuthorizationRequest(page.href)).toBeNull();
      }
    }
  });

  it("confines native browser handoff to the provider, its resource and the local return address", () => {
    const page = new URL("https://elevenlabs.io/app/oauth/authorize");
    page.search = new URLSearchParams({
      state: "s".repeat(22),
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: "x".repeat(43),
      client_id: buildClient.clientId,
      resource: eleven.url,
      redirect_uri: buildRedirect,
    }).toString();
    expect(buildAuthorizationRequest(page.href)?.redirectUri).toBe(buildRedirect);
    for (const [name, value] of Object.entries({
      client_id: "unknown",
      redirect_uri: "https://example.org/",
      resource: suno.url,
      code_challenge_method: "plain",
      state: "short",
    })) {
      const changed = new URL(page);
      changed.searchParams.set(name, value);
      expect(buildAuthorizationRequest(changed.href)).toBeNull();
    }
    expect(buildAuthorizationRequest(page.href.replace("elevenlabs.io", "example.org"))).toBeNull();
    page.searchParams.append("redirect_uri", buildRedirect);
    expect(buildAuthorizationRequest(page.href)).toBeNull();
  });

  it("notices explicit requests in an unsent draft without matching partial words", () => {
    expect(
      requestedProviders(
        "Use 11labs, Eleven Labs and FAL.ai, Tripo3D then Meshy or suno and Uthana",
      ).map((p) => p.id),
    ).toEqual(["suno", "elevenlabs", "fal", "tripo", "meshy", "uthana"]);
    expect(requestedProviders("fall through a mesh, shoot from a tripod")).toEqual([]);
  });
});
