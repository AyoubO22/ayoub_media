// La vraie page de connexion de Steam doit s'ouvrir dans une fenêtre de l'app. À lancer avec Electron, sur une machine qui a accès à Steam.
import { app, BrowserWindow, session } from "electron";
const NS = "http://specs.openid.net/auth/2.0";
const link = (back, realm) => `https://steamcommunity.com/openid/login?${new URLSearchParams({ "openid.ns": NS, "openid.mode": "checkid_setup", "openid.return_to": back, "openid.realm": realm, "openid.identity": `${NS}/identifier_select`, "openid.claimed_id": `${NS}/identifier_select` })}`;
const URLS = { localhost: link("http://localhost/ayoub-media-steam", "http://localhost/"), invalid: link("https://ayoub-media.invalid/steam", "https://ayoub-media.invalid/"), example: link("https://example.com/steam", "https://example.com/"), login: "https://steamcommunity.com/login/home/?goto=my" };
app.on("window-all-closed", () => {});
// pas d'attente au premier niveau : Electron n'est prêt qu'une fois ce module chargé
void app.whenReady().then(async () => {
for (const [name, url] of Object.entries(URLS)) for (const clean of [true, false]) {
  const ses = session.fromPartition(`essai-${name}-${clean}`);
  if (clean) ses.setUserAgent(ses.getUserAgent().replace(/ (Electron|ayoub-media|Ayoub Media|AyoubMedia)\/\S+/gi, ""));
  const w = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true } });
  let code = 0;
  w.webContents.on("did-navigate", (_e, _u, c) => { code = c; });
  await Promise.race([w.loadURL(url).catch((e) => console.log(e.message)), new Promise((r) => setTimeout(r, 12_000))]);
  await new Promise((r) => setTimeout(r, 1500));
  const text = await w.webContents.executeJavaScript("document.title + ' | ' + document.body.innerText.slice(0, 120).replace(/\\s+/g, ' ')").catch((e) => e.message);
  console.log(`steam ${name} ${clean ? "chrome" : "electron"} : ${code} | ${text}`);
  w.destroy();
}
app.quit();
});
