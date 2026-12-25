import type { Api } from "../main/main.ts";

interface Bridge { call(name: string, args: unknown[]): Promise<{ ok?: unknown; error?: string }>; on(cb: (name: string, data: any) => void): () => void; pathOf(f: File): string; mac: boolean }
export const bridge = (window as unknown as { bridge: Bridge }).bridge;

type Remote = { [K in keyof Api]: (...a: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> };
export const api = new Proxy({} as Remote, {
  get: (_t, name: string) => async (...args: unknown[]) => {
    const r = await bridge.call(name, args);
    if (r.error !== undefined) throw new Error(r.error);
    return r.ok;
  },
});
export const fileUrl = (item: string, file: string) => `app://local/file/${encodeURIComponent(item)}/${file}`;
export const coverUrl = (name: string) => `app://local/cover/${encodeURIComponent(name)}`;
