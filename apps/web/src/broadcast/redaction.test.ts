import { expect, it } from "vite-plus/test";
import { broadcastPage, canShowBrowserTab } from "./browserTabs";
import { redactBroadcastText } from "./redaction";

it("keeps public build details and hides private links, account details, host addresses and local paths", () => {
  const text = [
    "Level 3 · 24:15 · v1.2.3 · Asia-Pacific · https://example.test/game",
    "Player+test@example.test / 演示@example.test / 100.64.0.1:9000 / [2001:db8::7] / ::1",
    "Invite http://127.0.0.1:5392/00000000-0000-0000-0000-000000000000/",
    "Callback https://example.test/auth#join=abc / https://user:pass@example.test/one",
    "Machine https://vm.example.ts.net / http://studio.local:1234/demo",
    "Open '/Users/Test User/Game Folder' or C:\\Users\\Test User\\Game or /home/test/app",
    "Card 1111 2222 3333 4444",
  ].join("\n");
  expect(redactBroadcastText(text)).toBe(
    [
      "Level 3 · 24:15 · v1.2.3 · Asia-Pacific · https://example.test/game",
      "•••• / •••• / •••• / [••••] / ••••",
      "Invite ••••",
      "Callback •••• / ••••",
      "Machine •••• / ••••",
      "Open '••••' or •••• or ••••",
      "Card ••••",
    ].join("\n"),
  );
});

it("hides links that grant access through their path and keeps public pages readable", () => {
  const hidden = [
    "https://discord.com/api/webhooks/123456789012345678/Fake-token_1",
    "https://hooks.slack.com/services/T000/B000/fake",
    "https://example.test/share/abc123",
    "https://join.example.test/t/team/shared_invite/zt-fake",
    "https://example.test/d/1aB2cD3eF4gH5iJ6kL7mN8oP9q",
    "https://example.test/f/0123456789abcdef0123456789abcdef",
  ];
  expect(redactBroadcastText(hidden.join("\n"))).toBe(hidden.map(() => "••••").join("\n"));
  const shown = [
    "https://store.steampowered.com/app/440/Team_Fortress_2/",
    "https://studio.itch.io/hellbowl",
    "https://example.test/blog/2026-12-22-how-we-built-the-new-boss-fight",
    "https://example.test/webhooks",
  ].join("\n");
  expect(redactBroadcastText(shown)).toBe(shown);
});

it("hides network addresses and whole Windows paths, leaving comments and web links readable", () => {
  const cases = [
    ["Copied to //SWARM-1/Shared/x today", "Copied to •••• today"],
    ["//nas.local/games/a.uproject", "••••"],
    ["Open smb://nas/share then play", "Open •••• then play"],
    ["Paired with swarm-1.tail1234.ts.net.", "Paired with ••••."],
    ["swarm-1.tail1234.ts.net:4312/play ready", "•••• ready"],
    ["D:\\Games\\Night Lights\\a.js is ready", "•••• is ready"],
    ["Saved D:\\My Games\\Night Lights\\a.js, 3 of 4", "Saved ••••, 3 of 4"],
    ["C:\\Program Files (x86)\\Epic Games\\UE_5.8\\Build.bat failed", "•••• failed"],
    ["D:/Games/Night Lights/Night.uproject built", "•••• built"],
    ["\\\\SWARM-1\\My Share\\a.js copied", "•••• copied"],
    ["Copy D:\\Games\\a.js to E:\\Games\\b.js now", "Copy •••• to •••• now"],
  ] as const;
  for (const [text, masked] of cases) expect(redactBroadcastText(text)).toBe(masked);
  for (const shown of [
    "// Tune the jump and/or the dash",
    "//TODO tune the jump",
    "//cdn.example.com/lib/three.js",
    "https://example.test//assets/a.png",
    "Drive D: has 40 GB free, 3/4 used",
    "interface ts.network and options.ts.nettle",
    "Smb shares and night lights stay on",
  ])
    expect(redactBroadcastText(shown)).toBe(shown);
});

it("hides computer names in any letter case, but not inside other words", () => {
  const labels = ["SWARM-1", "Mac", "Sam’s PC (Art)"];
  expect(
    redactBroadcastText("swarm-1 / Swarm-1_log / SWARM-1 / sam’s pc (art) / MAC", labels),
  ).toBe("•••• / ••••_log / •••• / •••• / ••••");
  const shown = "SWARM-10, a swarm of 1, machine, macaroni and Sam’s PC";
  expect(redactBroadcastText(shown, labels)).toBe(shown);
});

it("reads a very long line of near matches without covering it", () => {
  for (const part of ["a.", "a ", "//", "//a", "a-", "C:\\a ", "C:/a b ", "smb:/", "x@"]) {
    const text = part.repeat(40_000) + " Ready to play";
    expect(redactBroadcastText(text, ["SWARM-1"]).endsWith(" Ready to play")).toBe(true);
  }
});

it("merges overlapping credential matches and masks secrets without assuming a specific provider", () => {
  const pemLabel = "PRIVATE KEY";
  const text = [
    'export PROVIDER_API_KEY="sk-demo-123" --token test-only',
    '{"clientSecret":"test secret","count":12,"api_key":"fixture"}',
    'password: "quoted \\"value\\" inside" tail',
    "Authorization: Bearer eyJfake.payload.signature",
    "Bearer example.fixture / github_pat_demo / sk-ant-demo / gl_sk_demo / cog_devin_demo",
    "npm_fixture / hf_draft / AKIAEXAMPLE / AIzaExample / AUTO-Q8RZ3NWD5KTC",
    'buildApiKey="demo" / refreshToken=sample / device code: 23AA-A3T2',
    ["-----BEGIN " + pemLabel + "-----", "fixture only", "-----END " + pemLabel + "-----"].join(
      "\n",
    ),
    "Ready to play",
  ].join("\n");
  expect(redactBroadcastText(text)).toBe(
    [
      "export PROVIDER_API_KEY=•••• --token ••••",
      '{"clientSecret":••••,"count":12,"api_key":••••}',
      "password: •••• tail",
      "Authorization: ••••",
      "Bearer •••• / •••• / •••• / •••• / ••••",
      "•••• / •••• / •••• / •••• / ••••",
      "buildApiKey=•••• / refreshToken=•••• / device code: ••••",
      "••••",
      "Ready to play",
    ].join("\n"),
  );
});

it("masks account and billing amounts without covering game prices or ordinary numbers", () => {
  const text = [
    "Account ID: cust-123 / routing number: 123456789 / card ending in 3456",
    "IBAN: XX00 DEMO 0000 0000 0000 / account notifications",
    "Balance: US$ 1,234.56 · invoice total: 12,50 € · spent 8.00 USD",
    "Payout £10 · API cost: $0.005, next level $15",
    "Buy a sword for $2.99 or 12 USD. Game price: €5.00. Level 4 costs $10.",
  ].join("\n");
  expect(redactBroadcastText(text)).toBe(
    [
      "Account ID: •••• / routing number: •••• / card ending in ••••",
      "IBAN: •••• / account notifications",
      "Balance: •••• · invoice total: •••• · spent ••••",
      "Payout •••• · API cost: ••••, next level $15",
      "Buy a sword for $2.99 or 12 USD. Game price: €5.00. Level 4 costs $10.",
    ].join("\n"),
  );
});

it("allows public pages in signed-in browser tabs, with a switch to hide the web", () => {
  for (const url of [
    "https://www.youtube.com/watch?v=example",
    "https://youtu.be/a",
    "https://x.com/home",
    "https://x.com/creator/status/123",
    "https://www.google.com/search?q=game+art",
    "https://studio.itch.io/example",
    "https://www.twitch.tv/videos/123",
  ]) {
    const navStatus = { _tag: "Success" as const, url, title: "Example" };
    const tab = {
      tabId: "test",
      threadId: "test",
      profileId: "signed-in",
      navStatus,
      canGoBack: false,
      canGoForward: false,
      updatedAt: "2026-12-01T00:00:00Z",
    };
    expect(canShowBrowserTab(tab, navStatus, undefined, true), url).toBe(true);
    expect(canShowBrowserTab(tab, navStatus, undefined, false)).toBe(false);
    expect(
      canShowBrowserTab({ ...tab, automationOwner: "helper" }, navStatus, undefined, true),
    ).toBe(false);
  }
});

it("covers private destinations, internal hosts, secret-bearing URLs and unrelated local tabs", () => {
  const origin = "http://127.0.0.1:4312";
  for (const url of [
    "https://mail.google.com/mail/u/0/#inbox",
    "https://gmail.com/",
    "https://accounts.google.com/",
    "https://x.com/i/chat/123",
    "https://x.com/messages",
    "https://x.com/%6dessages/123",
    "https://www.youtube.com/account",
    "https://x.com/settings/profile",
    "https://itch.io/dashboard",
    "https://example.org/oauth/callback",
    "https://example.org/#access_token=private",
    "https://example.org/?api_key=private",
    "https://example.org/?code=private",
    "https://name:pass@example.com/",
    "https://intranet/",
    "https://app.localhost/",
    "http://127.1/",
    "http://[::1]/",
    "http://192.168.0.1/",
    "data:text/html,test",
    "file:///test",
    "http://127.0.0.1:1234/",
    origin + "/?key=secret",
    origin + "/admin",
    origin + ".example.org/",
  ])
    expect(broadcastPage(url, origin), url).toBeNull();
  expect(broadcastPage(origin + "/")).toBeNull();
  expect(broadcastPage(origin + "/pic/game/screens/hud.png", origin)).toBe("viewer");
  expect(broadcastPage(origin + "/pic/game/screens/hud.png")).toBeNull();
  expect(broadcastPage(origin + "/pic/game/screens/other.html", origin)).toBeNull();
  expect(broadcastPage(origin + "/#/screen/game/1", origin)).toBe("viewer");
});
