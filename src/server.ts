import { isInstalled, installedPacks, installPack, removePack } from "./install"
import { resolveBackend, speak, transcribe, type BackendMode } from "./backends"
import type { Catalog, InstallState } from "./types"

export type ServerOptions = {
  catalog: Catalog
  dataDir: string
  token?: string
  backend?: BackendMode
  cors?: string
  whisperBin?: string
  piperBin?: string
  hexBin?: string
  sttEngine?: "whisper" | "hex"
  port?: number
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  })

export function createServer(options: ServerOptions) {
  const states = new Map<string, InstallState>()
  const backend = options.backend ?? "auto"
  const port = options.port ?? 0
  const cors = options.cors ?? "*"

  const backendOptions = () => ({
    mode: backend,
    dataDir: options.dataDir,
    catalog: options.catalog,
    whisperBin: options.whisperBin,
    piperBin: options.piperBin,
    hexBin: options.hexBin,
    sttEngine: options.sttEngine,
  })

  return Bun.serve({
    port,
    async fetch(request) {
      const url = new URL(request.url)
      const headers = {
        "access-control-allow-origin": cors,
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
      }

      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers })

      if (options.token && request.headers.get("authorization") !== `Bearer ${options.token}`) {
        return json({ error: "unauthorized" }, 401, headers)
      }

      if (url.pathname === "/health") {
        return json(
          {
            ok: true,
            backend: resolveBackend(backendOptions()),
            stt:
              (options.sttEngine ?? "whisper") === "hex" && (options.hexBin ?? Bun.which("hex"))
                ? "hex"
                : (options.whisperBin ?? Bun.which("whisper-cli") ?? Bun.which("main"))
                  ? "whisper"
                  : "echo",
            tts: (options.piperBin ?? Bun.which("piper")) ? "piper" : "echo",
            installed: (await installedPacks(options.dataDir)).length,
            total: options.catalog.packs.length,
          },
          200,
          headers,
        )
      }

      if (url.pathname === "/packs" && request.method === "GET") {
        const installed = await installedPacks(options.dataDir)
        const packs = await Promise.all(
          options.catalog.packs.map(async (pack) => ({
            id: pack.id,
            kind: pack.kind,
            engine: pack.engine,
            language: pack.language,
            name: pack.name,
            license: pack.license,
            licenseUrl: pack.licenseUrl,
            size: pack.files.reduce((total, file) => total + file.size, 0),
            installed: installed.includes(pack.id),
            state:
              states.get(pack.id) ??
              ({ status: installed.includes(pack.id) ? "installed" : "idle", received: 0, total: 0 } as const),
          })),
        )
        return json({ packs }, 200, headers)
      }

      if (url.pathname === "/packs/install" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { id?: string }
        const pack = options.catalog.packs.find((item) => item.id === body.id)
        if (!pack) return json({ error: "unknown pack" }, 404, headers)
        if (states.get(pack.id)?.status === "installing") return json({ error: "already installing" }, 409, headers)

        const total = pack.files.reduce((sum, file) => sum + file.size, 0)
        states.set(pack.id, { status: "installing", received: 0, total })
        void installPack(pack, options.dataDir, (received) => states.set(pack.id, { status: "installing", received, total }))
          .then(() => states.set(pack.id, { status: "installed", received: total, total }))
          .catch((error: Error) =>
            states.set(pack.id, { status: "error", received: 0, total, error: error.message }),
          )
        return json({ status: "installing", total }, 202, headers)
      }

      if (url.pathname.startsWith("/packs/") && request.method === "DELETE") {
        const id = url.pathname.split("/").at(-1)!
        await removePack(options.dataDir, id)
        states.delete(id)
        return json({ removed: id }, 200, headers)
      }

      if (url.pathname === "/transcribe" && request.method === "POST") {
        const audio = new Uint8Array(await request.arrayBuffer())
        if (!audio.byteLength) return json({ error: "empty audio" }, 400, headers)
        if (audio.byteLength > 50 * 1024 * 1024) return json({ error: "audio too large" }, 413, headers)
        try {
          const text = await transcribe(backendOptions(), { audio, lang: url.searchParams.get("lang") ?? "en-US" })
          return json({ text }, 200, headers)
        } catch (error) {
          return json({ error: (error as Error).message }, 503, headers)
        }
      }

      if (url.pathname === "/speak" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { text?: string; lang?: string }
        if (!body.text?.trim()) return json({ error: "text is required" }, 400, headers)
        try {
          const wav = await speak(backendOptions(), { text: body.text, lang: body.lang ?? "en-US" })
          return new Response(wav, { status: 200, headers: { ...headers, "content-type": "audio/wav" } })
        } catch (error) {
          return json({ error: (error as Error).message }, 503, headers)
        }
      }

      return json({ error: "not found" }, 404, headers)
    },
  })
}
