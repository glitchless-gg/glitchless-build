import type { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { create } from "zustand";

/** A tool the user lets one server's apps run without asking, in one chat. */
export interface McpAppToolGrant {
  readonly environmentId: EnvironmentId;
  readonly conversationThreadId: ThreadId;
  readonly server: string;
  readonly tool: string;
  readonly title: string;
  /** The app the user answered in, which shows how to take the choice back. */
  readonly itemId: TurnItemId;
}

const grantKey = (grant: McpAppToolGrant) =>
  JSON.stringify([grant.environmentId, grant.conversationThreadId, grant.server, grant.tool]);

/** Kept in memory only, so restarting the app always goes back to asking. */
export const useMcpAppToolGrants = create<{
  readonly grants: ReadonlyMap<string, McpAppToolGrant>;
}>(() => ({ grants: new Map() }));

export function revokeMcpAppTool(grant: McpAppToolGrant) {
  useMcpAppToolGrants.setState(({ grants }) => {
    const next = new Map(grants);
    next.delete(grantKey(grant));
    return { grants: next };
  });
}

const asking = new Map<string, Promise<unknown>>();

/** Asks once at a time per tool, so an answer also covers the calls that were waiting for it. */
export async function approveMcpAppTool(
  grant: McpAppToolGrant,
  ask: (remember: () => void) => Promise<boolean>,
): Promise<boolean> {
  const key = grantKey(grant);
  for (;;) {
    if (useMcpAppToolGrants.getState().grants.has(key)) return true;
    const earlier = asking.get(key);
    if (earlier === undefined) break;
    await earlier.catch(() => undefined);
  }
  const answer = ask(() =>
    useMcpAppToolGrants.setState(({ grants }) => ({ grants: new Map(grants).set(key, grant) })),
  );
  asking.set(key, answer);
  try {
    return await answer;
  } finally {
    asking.delete(key);
  }
}
