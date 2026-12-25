import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("bridge", {
  call: (name: string, args: unknown[]) => ipcRenderer.invoke("api", name, args),
  on: (cb: (name: string, data: unknown) => void) => {
    const f = (_e: unknown, name: string, data: unknown) => cb(name, data);
    ipcRenderer.on("event", f);
    return () => { ipcRenderer.off("event", f); };
  },
});
