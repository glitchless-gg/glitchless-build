import {
  type DevinCloudError,
  DevinCloudRequest,
  type DevinCloudSession,
  type DevinCloudStatus,
  type DevinSessionReport,
  DevinPullRequest,
  DevinSessionId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

type Auth = Pick<Extract<DevinCloudRequest, { type: "connect" }>, "orgId" | "token">;
type Start = Extract<DevinCloudRequest, { type: "start" }>;
type Session = Pick<DevinCloudSession, "sessionId" | "url" | "status" | "acu" | "pullRequest">;
type Receipt = Pick<Session, "acu" | "pullRequest">;
type Result<T> = { ok: true; value: T } | { ok: false; error: DevinCloudError };

const isSessionId = Schema.is(DevinSessionId);
const isRequest = Schema.is(DevinCloudRequest);
const isPullRequest = Schema.is(DevinPullRequest);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function statusOf(status: unknown, detail: unknown): DevinCloudStatus {
  switch (status) {
    case "running":
      if (detail === "waiting_for_user" || detail === "waiting_for_approval") return "waiting";
      if (detail === "finished") return "finished";
      return "running";
    case "new":
    case "claimed":
    case "resuming":
      return "running";
    case "suspended":
      return detail === "error" ? "failed" : "blocked";
    case "error":
      return "failed";
    case "exit":
      return "stopped";
    default:
      return "unknown";
  }
}

function firstPullRequest(pulls: unknown) {
  if (!Array.isArray(pulls)) return;
  for (const pr of pulls) {
    if (record(pr) && isPullRequest(pr.pr_url)) return pr.pr_url;
  }
}

// Browser links can omit the API prefix. Only normalize complete, opaque hex IDs.
function prefixed(value: unknown, prefix: "org" | "devin") {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value) ? `${prefix}-${value}` : value;
}

function readSession(data: unknown, orgId: string, expected?: string): Session | null {
  if (!record(data) || prefixed(data.org_id, "org") !== orgId) return null;
  const sessionId = prefixed(data.session_id, "devin");
  if (!isSessionId(sessionId)) return null;
  if (expected !== undefined && sessionId !== expected) return null;

  const acu = data.acus_consumed;
  const pullRequest = firstPullRequest(data.pull_requests);
  return {
    sessionId,
    url: `https://app.devin.ai/sessions/${sessionId}`,
    status: statusOf(data.status, data.status_detail),
    ...(typeof acu === "number" && Number.isFinite(acu) && acu >= 0 ? { acu } : {}),
    ...(pullRequest ? { pullRequest } : {}),
  };
}

function httpError(status: number, fallback: DevinCloudError): DevinCloudError {
  switch (status) {
    case 400:
    case 422:
      return "invalid";
    case 401:
      return "auth";
    case 403:
      return "denied";
    case 404:
    case 410:
      return "missing";
    case 402:
    case 429:
      return "limit";
    case 409:
      return "busy";
    default:
      return fallback;
  }
}

export function makeDevinApi(fetcher = globalThis.fetch) {
  async function request<T>(
    auth: Auth,
    method: "GET" | "POST" | "DELETE",
    path: string,
    read: (data: unknown) => T | null,
    body?: string,
  ): Promise<Result<T>> {
    if (!isRequest({ type: "connect", orgId: auth.orgId, token: auth.token })) {
      return { ok: false, error: "invalid" };
    }

    // An interrupted POST may already have started a billable VM. Don't retry it.
    const fallback = method === "POST" ? "uncertain" : "unavailable";
    try {
      const response = await fetcher(
        `https://api.devin.ai/v3/organizations/${auth.orgId}/${path}`,
        {
          method,
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          signal: AbortSignal.timeout(30_000),
          headers: {
            authorization: `Bearer ${auth.token}`,
            accept: "application/json",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body }),
        },
      );
      if (
        !response.ok ||
        (method === "DELETE" && response.status !== 200 && response.status !== 204)
      ) {
        await response.body?.cancel();
        return { ok: false, error: httpError(response.status, fallback) };
      }
      const value = read(response.status === 204 ? undefined : await response.json());
      return value === null ? { ok: false, error: fallback } : { ok: true, value };
    } catch {
      return { ok: false, error: fallback };
    }
  }

  return {
    async check(auth: Auth) {
      const list = (path: string) =>
        request(auth, "GET", path, (data) =>
          record(data) && Array.isArray(data.items) ? undefined : null,
        );
      // Playbooks need UseDevinSessions, the permission that starts sessions. Listing sessions
      // needs ViewOrgSessions instead, so it only decides when an account has no playbooks (410).
      const playbooks = await list("playbooks?first=1");
      return !playbooks.ok && playbooks.error === "missing" ? list("sessions?first=1") : playbooks;
    },
    async start(auth: Auth, input: Start, attachmentUrl?: string): Promise<Result<Session>> {
      if (
        !isRequest(input) ||
        input.type !== "start" ||
        auth.orgId !== input.orgId ||
        !Number.isSafeInteger(input.maxAcu) ||
        !!input.selection !== !!attachmentUrl ||
        (attachmentUrl && (input.repo || !attachmentUrl.startsWith("https://")))
      ) {
        return { ok: false, error: "invalid" };
      }
      const body = JSON.stringify({
        prompt: input.prompt,
        max_acu_limit: input.maxAcu,
        bypass_approval: false,
        memory_enabled: false,
        secret_ids: [],
        ...(attachmentUrl ? { attachment_urls: [attachmentUrl] } : {}),
        ...(input.repo ? { repos: [input.repo] } : {}),
        ...(input.platform ? { platform: input.platform } : {}),
      });
      const result = await request(
        auth,
        "POST",
        "sessions",
        (data) => {
          // Some create receipts only include the ID, URL and status. Confirm the
          // organization with one read rather than retrying the billable request.
          if (record(data) && data.org_id === undefined) {
            const id = prefixed(data.session_id, "devin");
            return isSessionId(id) ? id : null;
          }
          return readSession(data, auth.orgId);
        },
        body,
      );
      if (!result.ok) return result;
      const receipt = result.value;
      if (typeof receipt !== "string") return { ok: true, value: receipt };
      const verified = await request(auth, "GET", `sessions/${receipt}`, (data) =>
        readSession(data, auth.orgId, receipt),
      );
      return verified.ok ? verified : { ok: false, error: "uncertain" };
    },
    // Read only on request. Signed attachment URLs, prompts and full transcripts stay out of IPC.
    async report(
      auth: Auth,
      sessionId: string,
    ): Promise<Result<Omit<DevinSessionReport, "game" | "sessionId">>> {
      if (!isSessionId(sessionId)) return { ok: false, error: "invalid" };
      const path = `sessions/${sessionId}`;
      const clean = (value: string) =>
        value
          .replaceAll(auth.token, "••••")
          .replace(/https?:\/\/[^\s)]+/gi, "…")
          .replace(/[\p{Cf}]/gu, "")
          .trim();
      const [history, attachments] = await Promise.all([
        request(auth, "GET", path + "/messages?first=200", (data) => {
          if (!record(data) || !Array.isArray(data.items)) return null;
          // Messages are chronological. Never present an earlier page as the final answer.
          if (data.has_next_page) return { reply: "", partial: true };
          for (const item of data.items.toReversed()) {
            if (!record(item) || item.source !== "devin" || typeof item.message !== "string")
              continue;
            const text = clean(item.message);
            if (text) return { reply: text.slice(0, 16384), partial: text.length > 16384 };
          }
          return { reply: "", partial: false };
        }),
        request(auth, "GET", path + "/attachments", (data) => {
          if (!Array.isArray(data)) return null;
          const files = data.flatMap((item) => {
            if (!record(item) || item.source !== "devin" || typeof item.name !== "string")
              return [];
            const file = clean(item.name)
              .split(/[\\/]/)
              .at(-1)
              ?.replace(/\p{Cc}/gu, "")
              .slice(0, 256);
            return file ? [file] : [];
          });
          return { files: files.slice(0, 50), partial: files.length > 50 };
        }),
      ]);
      if (!history.ok && !attachments.ok) return history;
      return {
        ok: true,
        value: {
          reply: history.ok ? history.value.reply : "",
          files: attachments.ok ? attachments.value.files : [],
          partial:
            !history.ok || history.value.partial || !attachments.ok || attachments.value.partial,
        },
      };
    },
    async refresh(auth: Auth, sessionId: string): Promise<Result<Session>> {
      if (!isSessionId(sessionId)) {
        return { ok: false, error: "invalid" };
      }
      return request(auth, "GET", `sessions/${sessionId}`, (data) =>
        readSession(data, auth.orgId, sessionId),
      );
    },
    async stop(auth: Auth, sessionId: string): Promise<Result<Receipt>> {
      if (!isSessionId(sessionId)) {
        return { ok: false, error: "invalid" };
      }
      return request(auth, "DELETE", `sessions/${sessionId}`, (data) => {
        if (data === undefined) return {};
        const session = readSession(data, auth.orgId, sessionId);
        if (session?.status !== "stopped") return null;
        return {
          ...(session.acu !== undefined ? { acu: session.acu } : {}),
          ...(session.pullRequest ? { pullRequest: session.pullRequest } : {}),
        };
      });
    },
  };
}
