import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stopAniCli, streamWithAniCli } from "../src/main/anime.ts";

/** Remplace ani-cli par un script, le temps d'un essai. */
async function fake(script: string, run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(), "faux-ani-cli-")), old = process.env.PATH;
  await writeFile(path.join(dir, "ani-cli"), `#!/bin/sh\ncd "${dir}"\n${script}\n`);
  await chmod(path.join(dir, "ani-cli"), 0o755);
  process.env.PATH = `${dir}${path.delimiter}${old}`;
  try { await run(dir); } finally { process.env.PATH = old; await rm(dir, { recursive: true, force: true }); }
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function gone(pid: number) {
  for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 20));
  return !alive(pid);
}
// comme le menu fzf : un processus enfant qui attend sans fin
const HANG = "sleep 60 &\necho $! > enfant\nwait";
const childPid = async (dir: string) => {
  for (let i = 0; i < 100; i++) {
    const pid = Number(await readFile(path.join(dir, "enfant"), "utf8").catch(() => ""));
    if (pid) return pid;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("le faux ani-cli n'a pas démarré");
};

test("ani-cli : l'épisode est toujours précisé et deux demandes identiques n'en lancent qu'une", () => fake(
  'echo "$@" >> appels\nsleep 0.2\nprintf "All links:\\n1080 >https://v.test/a.m3u8|https://r.test/\\nSelected link:\\nhttps://v.test/a.m3u8\\n"',
  async (dir) => {
    const [a, b] = await Promise.all([streamWithAniCli("Gintama", 1), streamWithAniCli("Gintama", 1)]);
    assert.equal(a.video, "https://v.test/a.m3u8");
    assert.equal(a, b);
    assert.equal(await readFile(path.join(dir, "appels"), "utf8"), "--select-nth 1 --episode 1 Gintama\n");
    await streamWithAniCli("Gintama", 1); // terminée : une nouvelle demande repart
    assert.equal((await readFile(path.join(dir, "appels"), "utf8")).trim().split("\n").length, 2);
  }));

test("ani-cli : bloqué, il est arrêté avec ses enfants après le délai", () => fake(HANG, async (dir) => {
  await assert.rejects(streamWithAniCli("Bloqué", 1, 1500), /ne répond pas/);
  assert.ok(await gone(await childPid(dir)));
}));

test("ani-cli : quitter l'app arrête ce qui tourne encore", () => fake(HANG, async (dir) => {
  const job = assert.rejects(streamWithAniCli("Quitter", 1));
  const pid = await childPid(dir);
  stopAniCli();
  await job;
  assert.ok(await gone(pid));
}));
