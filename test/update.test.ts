import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildNumber, download, findUpdate, SWAP } from "../src/main/update.ts";

const data = Buffer.from("une version");
const sha = createHash("sha256").update(data).digest("hex");
const run = (n: number, more = {}) => ({ id: n * 10, run_number: n, conclusion: "success", repository: { id: 1 }, head_repository: { id: 1 }, ...more });

test("mise à jour : choix de la version, clé jamais envoyée ailleurs, empreinte", async () => {
  const leaks: unknown[] = [];
  const other = createServer((q, r) => { leaks.push(q.headers.authorization); r.end(data); });
  await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
  const there = `http://127.0.0.1:${(other.address() as any).port}/f`;
  const srv = createServer((q, r) => {
    if (q.headers.authorization !== "Bearer bonne") { r.writeHead(401).end("{}"); return; }
    if (q.url!.endsWith("/zip")) { r.writeHead(302, { location: there }).end(); return; }
    const m = q.url!.match(/runs\/(\d+)\/artifacts/);
    r.end(JSON.stringify(m ? { artifacts: m[1] === "130" ? [{ id: 7, name: "Ayoub-Media-puce-Apple", expired: true, digest: `sha256:${sha}` }] : ["Ayoub-Media-Intel", "Ayoub-Media-puce-Apple"].map((name, i) => ({ id: i, name, expired: false, digest: `sha256:${sha}`, size_in_bytes: data.length })) }
      : { workflow_runs: [run(9), run(12), run(11), run(13), run(20, { head_repository: { id: 2 } }), run(21, { conclusion: "failure" })] }));
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  try {
    const o = (await findUpdate("bonne", 10, "arm64", base))!;
    assert.equal(o.version, "1.0.12"); // 13 est périmée, 20 vient d'ailleurs, 21 a échoué
    assert.equal(await findUpdate("bonne", 13, "arm64", base), null);
    await assert.rejects(findUpdate("fausse", 1, "arm64", base), /périmée/);
    const f = path.join(await mkdtemp(path.join(os.tmpdir(), "maj-")), "v.zip");
    await download(o, "bonne", f, () => {});
    assert.deepEqual(await readFile(f), data);
    assert.deepEqual(leaks, [undefined]);
    await assert.rejects(download({ ...o, sha256: "0".repeat(64) }, "bonne", f, () => {}), /abîmé/);
  } finally { srv.close(); other.close(); }
  assert.equal(buildNumber("1.0.42"), 42); assert.equal(buildNumber("0.1.0"), 0);
});

test("mise à jour : échange après la fermeture, ancienne version remise en cas de problème", async () => {
  const d = await mkdtemp(path.join(os.tmpdir(), "maj-")), at = (n: string) => path.join(d, n);
  const make = async (n: string, v: string) => { await mkdir(at(n)); await writeFile(path.join(at(n), "v"), v); };
  const read = () => readFile(path.join(at("A.app"), "v"), "utf8");
  await make("A.app", "1"); await make("new", "2");
  const p = spawn("sleep", ["0.6"]);
  const swap = spawn("/bin/sh", ["-c", SWAP, "maj", String(p.pid), at("new"), at("A.app"), at("old"), at("echec"), "0"]);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(await read(), "1"); // l'app tourne encore
  await new Promise((r) => swap.on("exit", r));
  assert.equal(await read(), "2");
  spawnSync("/bin/sh", ["-c", SWAP, "maj", String(p.pid), at("absente"), at("A.app"), at("old"), at("echec"), "0"]);
  assert.equal(await read(), "2");
  assert.ok((await readFile(at("echec"), "utf8")).length > 0);
  await chmod(d, 0o755);
});
