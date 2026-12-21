import { expect, it } from "vite-plus/test";
import { gameTaskLabel } from "./gameTaskLabel";

it.each([
  [
    "/bin/zsh -lc 'cat >demo.js <<END\nlet n = 99\nEND\n/usr/bin/python3 -m http.server --bind 127.0.0.1 8517'",
    "Game server · 8517",
  ],
  ["cd public && npx vite --host localhost --port=5123", "Game server · 5123"],
  ["python -m http.server --bind 127.0.0.1", "Game server"],
  ["npx vite build --outDir /game/output", "Project build"],
  ["CI=1 npm run test", "Running tests"],
  ["node /game/scripts/update.js --port 8176", "Node.js task"],
  ["cat >demo <<'END'\npython -m http.server 4444\nEND", "Background command"],
  ["echo 'setup && python -m http.server 3333'", "Background command"],
  ["/private/tool --argument=hidden --port 8111", "Background command"],
])("labels the active task without exposing paths or source code: %j", (command, label) => {
  expect(gameTaskLabel(command)).toBe(label);
});
