import { loadCatalog } from "./catalog"
import { createServer } from "./server"
import type { BackendMode } from "./backends"

const port = Number(process.env.VOICE_PORT ?? 8767)
const dataDir = process.env.VOICE_DATA_DIR ?? `${process.env.HOME ?? "."}/.local/share/opencode-voice`
const catalogSource = process.env.VOICE_CATALOG ?? new URL("../catalog.json", import.meta.url).pathname
const catalog = await loadCatalog(catalogSource)

const server = createServer({
  catalog,
  dataDir,
  port,
  token: process.env.VOICE_TOKEN,
  backend: (process.env.VOICE_BACKEND as BackendMode | undefined) ?? "auto",
  cors: process.env.VOICE_CORS,
  whisperBin: process.env.WHISPER_BIN,
  piperBin: process.env.PIPER_BIN,
  hexBin: process.env.HEX_BIN,
  sttEngine: (process.env.VOICE_STT_ENGINE as "whisper" | "hex" | undefined) ?? "whisper",
})

console.log(`opencode-voice-local listening on http://127.0.0.1:${server.port}`)
console.log(`data: ${dataDir}`)
console.log(`packs: ${catalog.packs.length}`)
