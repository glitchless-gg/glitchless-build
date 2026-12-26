import { describe, expect, it, vi } from "vite-plus/test";
import { makeDevinApi } from "./DevinApi.ts";

const auth = { orgId: "org-studio", token: "cog_test_private" };
const start = {
  type: "start",
  orgId: auth.orgId,
  game: "private:game-id",
  prompt: "Play level 1",
  maxAcu: 5,
} as const;
const base = "https://api.devin.ai/v3/organizations/org-studio";
const session = {
  org_id: auth.orgId,
  session_id: "devin-first",
  status: "new",
  url: "https://app.devin.ai.evil.test/sessions/devin-first",
};
const expected = {
  sessionId: session.session_id,
  url: "https://app.devin.ai/sessions/devin-first",
};

describe("Devin cloud API", () => {
  it("reads a report using GET and exposes only the latest Devin text and output filenames", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          items: [
            { source: "devin", message: "Reviewing" },
            {
              source: "devin",
              message: "Movement passed " + auth.token + " https://private.test/signed?key=private",
            },
            { source: "user", message: "private follow-up" },
          ],
          has_next_page: false,
        }),
      )
      .mockResolvedValueOnce(
        Response.json([
          { name: "game.zip", source: "user", url: "private" },
          { name: "logs/console.log", source: "devin", url: "private" },
          { name: "state.log", source: "devin" },
          { name: "01-menu.png", source: "devin" },
        ]),
      );
    const report = await makeDevinApi(fetcher).report(auth, session.session_id);
    expect(report).toEqual({
      ok: true,
      value: {
        reply: "Movement passed •••• …",
        files: ["console.log", "state.log", "01-menu.png"],
        partial: false,
      },
    });
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [base + "/sessions/devin-first/messages?first=200", "GET"],
      [base + "/sessions/devin-first/attachments", "GET"],
    ]);
  });
  it("never labels the first page as the final reply or follows an untrusted cursor", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          items: [{ source: "devin", message: "stale" }],
          has_next_page: true,
          end_cursor: "https://example.test/",
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    const api = makeDevinApi(fetcher);
    expect(await api.report(auth, "devin-test/path")).toEqual({ ok: false, error: "invalid" });
    expect(await api.report(auth, session.session_id)).toEqual({
      ok: true,
      value: { reply: "", files: [], partial: true },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("checks access without starting a VM and sends only the approved brief and settings", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ items: [{ body: "private playbook" }] }))
      .mockResolvedValueOnce(Response.json(session));
    const api = makeDevinApi(fetcher);
    expect(await api.check(auth)).toEqual({ ok: true, value: undefined });
    expect(await api.start(auth, { ...start, repo: "team/game", platform: "windows" })).toEqual({
      ok: true,
      value: { ...expected, status: "running" },
    });
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`${base}/playbooks?first=1`, "GET"],
      [`${base}/sessions`, "POST"],
    ]);
    for (const [, init] of fetcher.mock.calls) {
      expect(init).toMatchObject({
        credentials: "omit",
        redirect: "error",
        signal: expect.any(AbortSignal),
        headers: { authorization: `Bearer ${auth.token}` },
      });
    }
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({
      prompt: start.prompt,
      max_acu_limit: start.maxAcu,
      repos: ["team/game"],
      platform: "windows",
      bypass_approval: false,
      memory_enabled: false,
      secret_ids: [],
    });
  });

  it.each([
    ["an account without playbooks", 410, 200, { ok: true, value: undefined }],
    ["a bad key", 401, 401, { ok: false, error: "auth" }],
    // A key that can only view sessions must not connect: it can't start one.
    ["a key that can't use sessions", 403, 200, { ok: false, error: "denied" }],
    ["a limited key without playbooks", 410, 403, { ok: false, error: "denied" }],
    ["a wrong organization", 404, 404, { ok: false, error: "missing" }],
    ["a wrong organization without playbooks", 410, 404, { ok: false, error: "missing" }],
  ])("checks %s", async (_, playbooks, sessions, result) => {
    const statuses = new Map([
      [`${base}/playbooks?first=1`, playbooks],
      [`${base}/sessions?first=1`, sessions],
    ]);
    const api = makeDevinApi(async (url, init) => {
      expect(init?.method).toBe("GET");
      return Response.json({ items: [] }, { status: statuses.get(String(url)) ?? 500 });
    });
    expect(await api.check(auth)).toEqual(result);
  });

  it("confirms a short creation receipt with one read and never replays the start", async () => {
    const id = "abc123de".repeat(4);
    const org = "fedcba98".repeat(4);
    const orgId = "org-" + org;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ session_id: id, status: "new" }))
      .mockResolvedValueOnce(Response.json({ session_id: id, org_id: org, status: "running" }))
      .mockResolvedValueOnce(Response.json({ session_id: "devin-" + id }))
      .mockResolvedValueOnce(Response.json({ session_id: id, org_id: "org-other" }));
    const run = () => makeDevinApi(fetcher).start({ ...auth, orgId }, { ...start, orgId });
    expect(await run()).toMatchObject({ ok: true, value: { sessionId: "devin-" + id } });
    expect(await run()).toEqual({ ok: false, error: "uncertain" });
    expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual([
      "POST",
      "GET",
      "POST",
      "GET",
    ]);
    expect(fetcher.mock.calls[1]?.[0]).toBe(
      `https://api.devin.ai/v3/organizations/${orgId}/sessions/devin-${id}`,
    );
  });

  it("doesn't guess a repository or machine when the user left those fields empty", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session));
    expect((await makeDevinApi(fetcher).start(auth, start)).ok).toBe(true);
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body).not.toHaveProperty("repos");
    expect(body).not.toHaveProperty("platform");
  });

  it("returns only the matching session's progress, usage and verified GitHub PR link", async () => {
    const pullRequest = "https://github.com/team/game/pull/12";
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          ...session,
          status: "running",
          status_detail: "waiting_for_approval",
          acus_consumed: 0.25,
          title: "private",
          pull_requests: [
            { pr_url: "https://github.com.evil.test/team/game/pull/1" },
            { pr_url: "https://github.com/team/../pull/2" },
            { pr_url: "https://github.com/team/game/pull/13?secret=private" },
            { pr_url: pullRequest },
          ],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const api = makeDevinApi(fetcher);
    expect(await api.refresh(auth, session.session_id)).toEqual({
      ok: true,
      value: { ...expected, status: "waiting", acu: 0.25, pullRequest },
    });
    expect(await api.stop(auth, session.session_id)).toEqual({ ok: true, value: {} });
    expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`${base}/sessions/devin-first`, "GET"],
      [`${base}/sessions/devin-first`, "DELETE"],
    ]);
  });

  it("reads the final usage and review link from a confirmed termination receipt", async () => {
    const pullRequest = "https://github.com/team/game/pull/21";
    const api = makeDevinApi(async () =>
      Response.json({
        ...session,
        status: "exit",
        acus_consumed: 3.125,
        pull_requests: [{ pr_url: pullRequest }],
        title: "private",
      }),
    );
    expect(await api.stop(auth, session.session_id)).toEqual({
      ok: true,
      value: { acu: 3.125, pullRequest },
    });
  });

  it("doesn't claim termination or repeat a DELETE when its outcome is unclear", async () => {
    const exit = { ...session, status: "exit", acus_consumed: 1 };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce(Response.json(exit, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ ...exit, session_id: "devin-other" }))
      .mockResolvedValueOnce(Response.json({ ...exit, org_id: "org-other" }))
      .mockResolvedValueOnce(
        Response.json({ ...exit, status: "running", status_detail: "finished" }),
      )
      .mockResolvedValueOnce(new Response("not JSON"));
    const api = makeDevinApi(fetcher);
    for (let i = 1; i <= 6; i++) {
      expect(await api.stop(auth, session.session_id)).toEqual({ ok: false, error: "unavailable" });
      expect(fetcher).toHaveBeenCalledTimes(i);
    }
  });

  it.each([
    ["running", "finished", "finished"],
    ["running", "waiting_for_user", "waiting"],
    ["suspended", "usage_limit_exceeded", "blocked"],
    ["exit", null, "stopped"],
    ["error", null, "failed"],
    ["future_status", "finished", "unknown"],
  ])("maps %s / %s to %s", async (status, detail, label) => {
    const api = makeDevinApi(async () =>
      Response.json({ ...session, status, status_detail: detail }),
    );
    expect(await api.refresh(auth, session.session_id)).toEqual({
      ok: true,
      value: { ...expected, status: label },
    });
  });

  it("refuses invalid requests before attaching credentials and rejects mismatched session replies", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...session, org_id: "org-other" }))
      .mockResolvedValueOnce(Response.json({ ...session, session_id: "devin-other" }));
    const api = makeDevinApi(fetcher);
    const invalid = { ok: false, error: "invalid" };
    expect(await api.check({ ...auth, orgId: "org-example/../other" })).toEqual(invalid);
    expect(await api.stop(auth, "devin-first?archive=true")).toEqual(invalid);
    expect(await api.start(auth, { ...start, maxAcu: 0 })).toEqual(invalid);
    expect(await api.start(auth, { ...start, orgId: "org-other" })).toEqual(invalid);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await api.start(auth, start)).toEqual({ ok: false, error: "uncertain" });
    expect(await api.refresh(auth, session.session_id)).toEqual({
      ok: false,
      error: "unavailable",
    });
  });

  it("does not retry or expose secrets when a billable POST might have gone through", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error(`Timeout ${auth.token}`))
      .mockResolvedValueOnce(new Response(auth.token, { status: 502 }))
      .mockResolvedValueOnce(new Response("not JSON"));
    const api = makeDevinApi(fetcher);
    for (let i = 1; i <= 3; i++) {
      expect(await api.start(auth, start)).toEqual({ ok: false, error: "uncertain" });
      expect(fetcher).toHaveBeenCalledTimes(i);
    }
  });

  it.each([
    [400, "invalid"],
    [401, "auth"],
    [403, "denied"],
    [404, "missing"],
    [429, "limit"],
  ] as const)("reduces HTTP %i to a safe error", async (status, error) => {
    const api = makeDevinApi(async () => Response.json({ detail: auth.token }, { status }));
    expect(await api.start(auth, start)).toEqual({ ok: false, error });
  });
});
