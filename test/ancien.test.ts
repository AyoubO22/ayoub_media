import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { takeOver } from "../src/main/ancien.ts";

const make = () => {
  const d = mkdtempSync(path.join(os.tmpdir(), "ancien-")), from = path.join(d, "Ayoub Media"), to = path.join(d, "Millemedia");
  mkdirSync(path.join(from, "Local Storage"), { recursive: true });
  writeFileSync(path.join(from, "settings.json"), "réglages"); writeFileSync(path.join(from, "Local Storage/a"), "vue"); writeFileSync(path.join(from, "playstation.json"), "psn");
  return { from, to, read: (n: string) => readFileSync(path.join(to, n), "utf8") };
};
test("ancien nom : tout est repris une seule fois", () => {
  const { from, to, read } = make();
  mkdirSync(path.join(to, "Local Storage"), { recursive: true }); // dossier vide posé par le premier lancement
  assert.equal(takeOver(from, to), "reprise");
  assert.deepEqual([read("settings.json"), read("playstation.json"), read("Local Storage/a"), existsSync(from)], ["réglages", "psn", "vue", false]);
  assert.equal(takeOver(from, to), "rien");
});
test("ancien nom : jamais par-dessus des réglages déjà là, ni pendant que l'ancienne app tourne", () => {
  const a = make(); mkdirSync(a.to); writeFileSync(path.join(a.to, "settings.json"), "nouveaux");
  assert.equal(takeOver(a.from, a.to), "rien"); assert.equal(a.read("settings.json"), "nouveaux");
  const b = make(); symlinkSync(`mac-${process.pid}`, path.join(b.from, "SingletonLock"));
  assert.equal(takeOver(b.from, b.to), "ouverte"); assert.ok(existsSync(path.join(b.from, "settings.json")));
  const c = make(); symlinkSync("mac-999999999", path.join(c.from, "SingletonLock")); // verrou d'une app plantée
  assert.equal(takeOver(c.from, c.to), "reprise"); assert.equal(c.read("settings.json"), "réglages");
});
