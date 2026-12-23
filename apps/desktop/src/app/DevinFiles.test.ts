// oxlint-disable effecttsgo/node-builtin-import -- Exercise real native links and isolated user-selected folders.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import JSZip from "jszip";
import { expect, it, vi } from "vite-plus/test";
import { previewDevinFiles, uploadDevinFiles } from "./DevinFiles.ts";

const auth = { orgId: "org-test", token: "cog_fixture_only" };
const sandbox = () => NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "game-share-"));

it("uploads only reviewed relative paths and keeps the original asset bytes", async () => {
  await using dir = await sandbox();
  const root = NodePath.join(dir.path, "game");
  const asset = Buffer.from([1, 25, 0, 4, 243, 122]);
  const index = '<script src="assets/glitchless.js"></script>';
  const sdk = 'init({clientToken:"gl_pub_dev"})';
  for (const [file, data] of [
    ["index.html", index],
    ["assets/glitchless.js", sdk],
    ["assets/hero.glb", asset],
    ["node_modules/vendor/bundle.js", "local cache"],
    [".git/config.json", "{}"],
    [".env.local.json", "{}"],
    ["keys/credentials.json", "{}"],
    ["config.json", '{"apiKey":"fixture_value"}'],
    ["debug.ini", "API_KEY=fixture_token_value"],
    ["glitchless.live.js", "client settings"],
    ["backup.zip", "an archive"],
    ["public.js", 'export default "cog_fixture_only"'],
    ["docs/notes.md", ["-----BEGIN", "PRIVATE", "KEY-----"].join(" ")],
    ["art/blob.bin", Buffer.from([0, 7, ...Buffer.from("ghp_fixture_only")])],
  ] as const) {
    const path = NodePath.join(root, file);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, data);
  }
  const external = NodePath.join(dir.path, "external");
  await NodeFSP.mkdir(external);
  await NodeFSP.writeFile(NodePath.join(external, "other.txt"), "outside");
  await NodeFSP.link(NodePath.join(external, "other.txt"), NodePath.join(root, "copy.txt"));
  await NodeFSP.symlink(external, NodePath.join(root, "shortcut"), "junction");
  expect(await previewDevinFiles(NodePath.join(root, "shortcut") + NodePath.sep)).toEqual({
    ok: false,
    error: "files",
  });
  if (NodePath.sep === "/") {
    await NodeFSP.symlink(NodePath.join(external, "other.txt"), NodePath.join(root, "linked.txt"));
    await NodeFSP.writeFile(NodePath.join(root, "a\\..\\file.txt"), "unsafe name");
  }
  const preview = await previewDevinFiles(root);
  expect.assert(preview.ok);
  expect(preview.value.files).toEqual(["assets/glitchless.js", "assets/hero.glb", "index.html"]);
  expect(preview.value.bytes).toBe(Buffer.byteLength(index + sdk) + asset.length);
  const url = "https://api.devin.ai/v3/organizations/org-test/attachments/example";
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ attachment_id: "example", name: "game.zip", url }));
  expect(await uploadDevinFiles(auth, root, preview.value.digest, send)).toEqual({
    ok: true,
    value: url,
  });
  expect(send).toHaveBeenCalledTimes(1);
  const [destination, init] = send.mock.calls[0]!;
  expect(destination).toBe("https://api.devin.ai/v3/organizations/org-test/attachments");
  expect(init).toMatchObject({
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers: { authorization: "Bearer " + auth.token },
  });
  expect.assert(init?.body instanceof FormData);
  const archive = init.body.get("file");
  expect.assert(archive instanceof File);
  expect(archive.name).toBe("game.zip");
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  expect(Object.keys(zip.files).sort()).toEqual(preview.value.files);
  expect(await zip.file("assets/hero.glb")!.async("nodebuffer")).toEqual(asset);
  expect(await zip.file("index.html")!.async("string")).toBe(index);
});

it("cannot upload different content or substitute paths after selection", async () => {
  await using dir = await sandbox();
  const file = NodePath.join(dir.path, "game.js");
  await NodeFSP.writeFile(file, "draft 1");
  const preview = await previewDevinFiles(dir.path);
  expect.assert(preview.ok);
  const send = vi.fn<typeof fetch>();
  const submit = () => uploadDevinFiles(auth, dir.path, preview.value.digest, send);
  await NodeFSP.writeFile(file, "draft 2");
  expect(await submit()).toEqual({ ok: false, error: "changed" });
  await NodeFSP.writeFile(file, "draft 1");
  await NodeFSP.rename(file, NodePath.join(dir.path, "other.js"));
  expect(await submit()).toEqual({ ok: false, error: "changed" });
  await NodeFSP.writeFile(file, "draft 1");
  expect(await submit()).toEqual({ ok: false, error: "changed" });
  expect(send).not.toHaveBeenCalled();
});

it("refuses oversized files, keeps provider errors private and never retries an upload", async () => {
  await using dir = await sandbox();
  const file = NodePath.join(dir.path, "scene.glb");
  await NodeFSP.writeFile(file, "model");
  await NodeFSP.truncate(file, 100 * 1024 * 1024 + 1);
  expect(await previewDevinFiles(dir.path)).toEqual({ ok: false, error: "tooLarge" });
  await NodeFSP.writeFile(file, "model");
  const preview = await previewDevinFiles(dir.path);
  expect.assert(preview.ok);
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("private rejection", { status: 413 }))
    .mockResolvedValueOnce(Response.json({ url: "file:///private" }))
    .mockRejectedValueOnce(new Error("private error"));
  const submit = () => uploadDevinFiles(auth, dir.path, preview.value.digest, send);
  expect(await submit()).toEqual({ ok: false, error: "tooLarge" });
  expect(await submit()).toEqual({ ok: false, error: "unavailable" });
  expect(await submit()).toEqual({ ok: false, error: "unavailable" });
  expect(send).toHaveBeenCalledTimes(3);
});
