import { boardSession } from "../gameLibrary.ts";
import { isPosixAbsolutePath, isWindowsAbsolutePath } from "@t3tools/shared/path";
import { gameProfile } from "@t3tools/shared/gameSkills";
import { localEditorTools, localGameTools, referenceProjectKey } from "@t3tools/shared/glitchless";
import * as NodeURL from "node:url";
import {
  type AgentToolsList,
  type AgentToolsMcpServer,
  type AgentToolsSkill,
  mcpServerTransportSummary,
  type ProjectId,
  type ProviderInstanceId,
  type ResolvedMcpServer,
  type ServerProvider,
  type ServerSettings,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import {
  applyThreadToolOverrides,
  isSkillDisabled,
  isT3McpServer,
} from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";

/**
 * A thread's tools from secret-materialized settings: project overrides, then
 * the thread's own, disabled servers dropped. The fingerprint covers the full
 * config (a rotated secret counts) and is only compared, never sent.
 */
export function resolveAgentTools(
  settings: ServerSettings,
  projectId: ProjectId | null,
  threadOverrides?: ThreadToolOverrides,
): McpProviderSessionTools {
  const effective = applyThreadToolOverrides(
    resolveProjectSettings(settings, projectId).settings,
    threadOverrides,
  );
  const servers: ResolvedMcpServer[] = Object.entries(effective.mcpServers)
    .filter(([, server]) => server.enabled)
    .map(([name, { transport }]) => {
      const eager =
        transport.type === "stdio" && settings.eagerMcpServers.includes(name)
          ? { eager: true }
          : {};
      // Launch our tools from this Build install, independent of the game or agent's PATH.
      const entry = process.env.GLITCHLESS_BUILD_RUNTIME;
      if (entry && transport.type === "stdio" && transport.command === "glitchless-build-tools") {
        const env =
          projectId &&
          name === "glitchless-ui" &&
          transport.args.length === 1 &&
          transport.args[0] === name &&
          !transport.env.length
            ? [
                {
                  name: "GLITCHLESS_UI_PROJECT",
                  value: referenceProjectKey(projectId),
                  sensitive: false,
                },
              ]
            : transport.env;
        return {
          name,
          ...eager,
          transport: {
            ...transport,
            command: process.execPath,
            args: [entry, ...transport.args],
            env: process.versions.electron
              ? [
                  ...env.filter((variable) => variable.name !== "ELECTRON_RUN_AS_NODE"),
                  { name: "ELECTRON_RUN_AS_NODE", value: "1", sensitive: false },
                ]
              : env,
          },
        };
      }
      return { name, transport, ...eager };
    })
    .toSorted((left, right) => left.name.localeCompare(right.name));
  // A server T3 itself gives the agent has its own switch; the list only reaches the agent's own.
  const agentServersOff = settings.disabledAgentMcpServers.filter(
    (name) => !isT3McpServer(settings, name),
  );
  return agentTools(servers, effective.disabledSkills, agentServersOff);
}

/** Only Build's own tools use the thread directory. Leave custom MCP processes alone. */
export function isLocalGameTool({ transport }: ResolvedMcpServer) {
  return (
    transport.type === "stdio" &&
    transport.command === process.execPath &&
    !!process.env.GLITCHLESS_BUILD_RUNTIME &&
    transport.args[0] === process.env.GLITCHLESS_BUILD_RUNTIME &&
    (localGameTools.some((id) => id === transport.args[1]) ||
      localEditorTools.some((tool) => tool.bridge === "native" && tool.id === transport.args[1]))
  );
}

function editorPreset(server: ResolvedMcpServer) {
  const { transport } = server;
  if (transport.type !== "http" || transport.headers.length || transport.oauth) return;
  return localEditorTools.find(
    (tool) =>
      tool.category === "engine" &&
      tool.bridge === "http" &&
      tool.id === server.name &&
      tool.url === transport.url,
  );
}

export function hasEditorPreset(tools: McpProviderSessionTools) {
  return tools.servers.some(editorPreset);
}

// A global editor connection stays available in its own games. Only scope
// exact presets, and let a project or thread deliberately connect both.
export function scopeGameEditors(
  tools: McpProviderSessionTools,
  entries: readonly string[],
  project: ServerSettings["projectSettingsOverrides"][ProjectId] | undefined,
  thread: ThreadToolOverrides | undefined,
): McpProviderSessionTools {
  const choice = project?.gameDirection?.engine?.trim().toLowerCase();
  if (!choice && !entries.includes("glitchless.build.json")) return tools;
  const detected = gameProfile(entries);
  const engine = choice === "browser" ? "web" : choice || detected;
  if (!["web", "unity", "unreal", "godot", "roblox"].includes(engine)) return tools;
  const servers = tools.servers.filter((server) => {
    if (project?.mcpServers?.[server.name] || thread?.mcpServers?.[server.name]) return true;
    const preset = editorPreset(server);
    if (!preset || !("engineKey" in preset)) return true;
    return preset.engineKey === engine || preset.engineKey === detected;
  });
  return servers.length === tools.servers.length
    ? tools
    : agentTools(servers, tools.disabledSkills, tools.disabledAgentMcpServers);
}

export function scopeLocalGameTools(
  tools: McpProviderSessionTools,
  root: string | null | undefined,
  windows: boolean,
  boardRoot?: string | undefined,
): McpProviderSessionTools {
  if (!tools.servers.some(isLocalGameTool)) return tools;
  // A file URL is one literal argument even for paths with spaces, # or
  // environment reference syntax. Include it in the provider session fingerprint.
  const isAbsolute = windows ? isWindowsAbsolutePath : isPosixAbsolutePath;
  const folder = root && isAbsolute(root) ? NodeURL.pathToFileURL(root, { windows }).href : null;
  const servers = tools.servers.flatMap((server): ResolvedMcpServer[] => {
    const { transport } = server;
    if (!isLocalGameTool(server) || transport.type !== "stdio") return [server];
    // An unknown game must never fall back to the provider process's folder.
    if (!folder) return [];
    // A helper owns only its assignment folder. The review board is shared
    // with the lead. Only the packaged board adapter receives the parent.
    const board =
      transport.args[1] === "glitchless-local" && boardRoot && isAbsolute(boardRoot)
        ? ["--board-root", NodeURL.pathToFileURL(boardRoot, { windows }).href]
        : [];
    const session =
      server.name === "glitchless-local" &&
      transport.args[1] === "glitchless-local" &&
      transport.args.length === 2 &&
      transport.env.every((v) => v.name === "ELECTRON_RUN_AS_NODE" && v.value === "1") &&
      root &&
      (!boardRoot || board.length > 0)
        ? boardSession(boardRoot ?? root, !boardRoot)
        : undefined;
    return [
      {
        ...server,
        transport: {
          ...transport,
          args: [...transport.args, "--game-root", folder, ...board],
          ...(session
            ? {
                env: [
                  ...transport.env.filter((v) => v.name !== "GLITCHLESS_BOARD_SESSION"),
                  { name: "GLITCHLESS_BOARD_SESSION", value: session, sensitive: true },
                ],
              }
            : {}),
        },
      },
    ];
  });
  return agentTools(servers, tools.disabledSkills, tools.disabledAgentMcpServers);
}

/** One of Build's own tools as settings define it, without what `scopeLocalGameTools` added. */
export function unscopedGameTool(server: ResolvedMcpServer): ResolvedMcpServer {
  const { transport } = server;
  if (!isLocalGameTool(server) || transport.type !== "stdio") return server;
  let end = transport.args.length;
  if (transport.args[end - 2] === "--board-root") end -= 2;
  if (transport.args[end - 2] !== "--game-root") return server;
  return {
    ...server,
    transport: {
      ...transport,
      args: transport.args.slice(0, end - 2),
      env: transport.env.filter(({ name }) => name !== "GLITCHLESS_BOARD_SESSION"),
    },
  };
}

export function agentTools(
  servers: ReadonlyArray<ResolvedMcpServer>,
  skills: ReadonlyArray<string>,
  agentServersOff: ReadonlyArray<string> = [],
): McpProviderSessionTools {
  const disabledSkills = [...new Set(skills)].toSorted();
  const disabledAgentMcpServers = [...new Set(agentServersOff)].toSorted();
  const fingerprint =
    servers.length === 0 && disabledSkills.length === 0 && disabledAgentMcpServers.length === 0
      ? ""
      : JSON.stringify({ servers, disabledSkills, disabledAgentMcpServers });
  return {
    servers,
    disabledSkills,
    ...(disabledAgentMcpServers.length === 0 ? {} : { disabledAgentMcpServers }),
    fingerprint,
  };
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name);

/**
 * What a thread's sessions get, for a client to show. Skills come from the
 * providers' own scans; one a provider's config already turns off is left out,
 * since T3 can only add "off" rules.
 */
export function listAgentTools(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly overrides: ThreadToolOverrides | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** The folder the thread's agents work in; its scanned skills replace the machine's, as in the composer. */
  readonly cwd?: string | undefined;
}): AgentToolsList {
  const project = resolveProjectSettings(input.settings, input.projectId).settings;
  const effective = applyThreadToolOverrides(project, input.overrides);
  const projectEntries =
    input.projectId === null
      ? undefined
      : input.settings.projectSettingsOverrides[input.projectId]?.mcpServers;
  const mcpServers = Object.entries(project.mcpServers)
    .map(([name, server]): AgentToolsMcpServer => {
      const own = projectEntries !== undefined && Object.hasOwn(projectEntries, name);
      return {
        name,
        summary: mcpServerTransportSummary(server.transport),
        definedBy: own && projectEntries[name]!.transport !== undefined ? "project" : "settings",
        settingsEnabled: server.enabled,
        enabled: effective.mcpServers[name]!.enabled,
      };
    })
    .toSorted(byName);
  const skills = new Map<
    string,
    { name: string; description?: string; providers: ProviderInstanceId[] }
  >();
  for (const provider of input.providers) {
    const workspace = provider.workspaceSnapshots?.find((snapshot) => snapshot.cwd === input.cwd);
    for (const skill of workspace?.skills ?? provider.skills) {
      if (!skill.enabled) continue;
      const key = skill.name.toLowerCase();
      const entry = skills.get(key) ?? {
        name: skill.name,
        ...(skill.description === undefined ? {} : { description: skill.description }),
        providers: [],
      };
      if (!entry.providers.includes(provider.instanceId)) entry.providers.push(provider.instanceId);
      skills.set(key, entry);
    }
  }
  return {
    mcpServers,
    skills: [...skills.values()]
      .map((skill): AgentToolsSkill => ({
        ...skill,
        settingsEnabled: !isSkillDisabled(project.disabledSkills, skill.name),
        enabled: !isSkillDisabled(effective.disabledSkills, skill.name),
      }))
      .toSorted(byName),
  };
}
