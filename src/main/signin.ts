// La page de connexion de Sony ou de Steam, dans une fenêtre à part dont rien n'est gardé.
import { randomUUID } from "node:crypto";
import { type BrowserWindow as Win, BrowserWindow, session, shell } from "electron";

/** Rend l'adresse de retour, qui commence par `back`, ou null si la fenêtre a été fermée. */
export function askSignIn(title: string, url: string, back: string, parent?: Win): Promise<string | null> {
  const ses = session.fromPartition(`connexion-${randomUUID()}`);
  const agent = ses.getUserAgent().replace(/ (Electron|ayoub-media|Ayoub Media|AyoubMedia)\/\S+/gi, "");
  ses.setUserAgent(agent);
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  const w = new BrowserWindow({ width: 520, height: 740, parent, title, backgroundColor: "#ffffff", webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  return new Promise((ok) => {
    const take = (to?: string) => { if (!to?.startsWith(back)) return false; ok(to); setImmediate(() => { if (!w.isDestroyed()) w.close(); }); return true; };
    // l'adresse de retour ne mène nulle part (celle de Sony est son app mobile) : on la lit au passage, sans la suivre
    ses.webRequest.onHeadersReceived((d, cb) => {
      const to = Object.entries(d.responseHeaders ?? {}).find(([k]) => k.toLowerCase() === "location")?.[1]?.[0];
      cb({ cancel: take(to) });
    });
    const stop = (e: Electron.Event, to: string) => { if (take(to) || !/^https?:/.test(to)) e.preventDefault(); };
    w.webContents.on("will-redirect", (e) => stop(e, e.url));
    w.webContents.on("will-navigate", (e) => stop(e, e.url));
    w.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https:/.test(u)) void shell.openExternal(u); return { action: "deny" }; });
    w.on("page-title-updated", (e) => e.preventDefault());
    w.on("closed", () => { ok(null); void ses.clearStorageData().catch(() => {}); });
    void w.loadURL(url).catch(() => {}); // une erreur s'affiche dans la fenêtre
  });
}
