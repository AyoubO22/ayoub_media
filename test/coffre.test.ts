import assert from "node:assert/strict";
import { test } from "node:test";
import { isSealed, type Keychain, lock, unlock, Vault } from "../src/main/coffre.ts";

const chain = (key: string | null = null): Keychain & { key: string | null } => ({ key, async read() { return this.key; }, async write(k) { this.key = k; } });
const refused: Keychain = { read: async () => { throw new Error("refusé"); }, write: async () => {} };

test("coffre : illisible dans le fichier, relu au lancement suivant", async () => {
  const c = chain(), v = await Vault.open(c);
  const file = JSON.stringify(lock(v, { tmdbKey: "ma-cle-tmdb", steamKey: "", theme: "dark" } as any, {}));
  assert.ok(!file.includes("ma-cle-tmdb")); assert.ok(file.includes('"theme":"dark"')); assert.ok(!file.includes(c.key!));
  const again = unlock(await Vault.open(c), JSON.parse(file));
  assert.deepEqual([again.settings.tmdbKey, again.settings.steamKey, again.plain, again.stuck], ["ma-cle-tmdb", "", false, {}]);
  assert.notEqual(v.seal("tmdbKey", "x"), v.seal("tmdbKey", "x")); // deux clés pareilles ne se voient pas
  assert.equal(v.unseal("steamKey", v.seal("tmdbKey", "x")), null); // une valeur recopiée ailleurs ne s'ouvre pas
});
test("coffre : des clés en clair sont reprises puis chiffrées", async () => {
  const v = await Vault.open(chain()), u = unlock(v, { updateKey: "en-clair" });
  assert.deepEqual([u.settings.updateKey, u.plain], ["en-clair", true]);
  assert.ok(isSealed(lock(v, u.settings, u.stuck).updateKey));
});
test("coffre : Trousseau refusé ou clé changée, rien n'est perdu", async () => {
  const c = chain(), sealed = lock(await Vault.open(c), { tmdbKey: "abc", steamKey: "def" }, {});
  for (const other of [refused, chain()]) {
    const v = await Vault.open(other), u = unlock(v, sealed);
    assert.equal(u.settings.tmdbKey, "");
    const saved = lock(v, u.settings, u.stuck);
    assert.equal(saved.tmdbKey, sealed.tmdbKey); // réécrite telle quelle
    assert.equal(unlock(await Vault.open(c), saved).settings.steamKey, "def");
  }
  const off = await Vault.open(refused);
  assert.equal(off.safe, false); assert.equal(off.seal("tmdbKey", "abc"), "abc");
  assert.equal((await Vault.open({ read: async () => null, write: async () => {} })).safe, false); // écriture perdue : on ne chiffre pas avec une clé fantôme
});
