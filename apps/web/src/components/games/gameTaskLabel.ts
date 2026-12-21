import { lastShellCommandTokens } from "@t3tools/client-runtime/work-log/command-label";
import { msg } from "gt-react";
import { m, type MessageResolver } from "~/i18n/messages";

function serverLabel(port: string | undefined, resolve: MessageResolver) {
  return port && /^\d{1,5}$/u.test(port) && Number(port) > 0 && Number(port) <= 65535
    ? resolve(msg`Game server · ${{ port }}`)
    : resolve(msg("Game server"));
}

function pythonPort(args: readonly string[]) {
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i]!;
    if (["-b", "--bind", "-d", "--directory", "-p", "--protocol"].includes(word)) i += 1;
    else if (!word.startsWith("-")) return word;
  }
  return undefined;
}

function portOption(args: readonly string[]) {
  for (const [i, word] of args.entries()) {
    if (word === "--port" || word === "-p" || word === "--listen" || word === "-l")
      return args[i + 1];
    if (word.startsWith("--port=") || word.startsWith("--listen=")) return word.split("=")[1];
  }
  return undefined;
}

// Only known launchers and explicit ports belong in a task label. Paths, arguments
// and provider descriptions can contain source code or credentials.
export function gameTaskLabel(command: string, resolve: MessageResolver = m, fallback?: string) {
  const tokens = lastShellCommandTokens(command) ?? [];
  const index = tokens.findIndex((word) => !/^(?:env$|exec$|nohup$|[A-Za-z_]\w*=)/u.test(word));
  const program = tokens[index]
    ?.split(/[\\/]/u)
    .at(-1)
    ?.toLowerCase()
    .replace(/\.(?:exe|cmd)$/u, "");
  const args = tokens.slice(index + 1);
  const [action, name] = args;

  if (program && /^(?:python(?:\d+(?:\.\d+)?)?|py)$/u.test(program)) {
    if (action === "-m" && name === "http.server")
      return serverLabel(pythonPort(args.slice(2)), resolve);
    if (action === "-m" && name === "pytest") return resolve(msg("Running tests"));
    return resolve(msg("Python task"));
  }

  if (program && /^(?:npm|pnpm|yarn|bun|vp)$/u.test(program)) {
    const script = action === "run" ? name : action;
    switch (script) {
      case "test":
        return resolve(msg("Running tests"));
      case "build":
        return resolve(msg("Project build"));
      case "dev":
        return resolve(msg("Development script"));
      case "start":
        return resolve(msg("Start script"));
      case "install":
      case "ci":
        return resolve(msg("Installing packages"));
    }
  }

  const tool = program === "npx" || program === "bunx" ? action : program;
  const subcommand = tool === program ? action : name;
  switch (tool) {
    case "vite":
      if (subcommand === "build") return resolve(msg("Project build"));
      if (
        subcommand &&
        !subcommand.startsWith("-") &&
        !["dev", "serve", "preview"].includes(subcommand)
      )
        break;
      return serverLabel(portOption(args), resolve);
    case "http-server":
    case "serve":
      return serverLabel(portOption(args), resolve);
    case "vitest":
    case "pytest":
    case "jest":
      return resolve(msg("Running tests"));
    case "playwright":
      if (subcommand === "test") return resolve(msg("Running tests"));
      break;
    case "node":
      return resolve(msg("Node.js task"));
    case "godot":
    case "godot4":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Official engine name.
      return "Godot";
    case "unity":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Official engine name.
      return "Unity";
    case "unrealeditor":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Official editor name.
      return "Unreal Editor";
    case "sleep":
      return resolve(msg("Timer"));
  }
  return fallback ?? resolve(msg("Background command"));
}
