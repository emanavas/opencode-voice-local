import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pickSttPack, pickVoicePack } from "./catalog"
import type { Catalog } from "./types"
import { silentWav } from "./wav"

export type BackendMode = "auto" | "echo" | "command"

export type BackendOptions = {
  mode: BackendMode
  dataDir: string
  catalog: Catalog
  whisperBin?: string
  piperBin?: string
}

export function resolveBackend(options: BackendOptions): "command" | "echo" {
  if (options.mode === "echo") return "echo"
  const whisper = options.whisperBin ?? Bun.which("whisper-cli") ?? Bun.which("main")
  const piper = options.piperBin ?? Bun.which("piper")
  if (options.mode === "command") {
    if (!whisper || !piper) throw new Error("command backend needs whisper-cli and piper on PATH")
    return "command"
  }
  return whisper && piper ? "command" : "echo"
}

export async function transcribe(
  options: BackendOptions,
  input: { audio: Uint8Array; lang: string },
): Promise<string> {
  if (resolveBackend(options) === "echo") {
    return `transcripción de prueba (${input.audio.byteLength} bytes)`
  }

  const pack = pickSttPack(options.catalog)
  if (!pack) throw new Error("no speech-to-text pack in the catalog")
  const bin = options.whisperBin ?? Bun.which("whisper-cli") ?? Bun.which("main")
  if (!bin) throw new Error("whisper-cli not found")
  const model = join(options.dataDir, "packs", pack.id, pack.files[0].url.split("/").pop()!)
  if (!(await Bun.file(model).exists())) throw new Error(`speech model not installed: ${pack.id}`)

  const file = join(tmpdir(), `voice-${crypto.randomUUID()}.wav`)
  await Bun.write(file, input.audio)
  const language = input.lang.split("-")[0]
  const process = Bun.spawn([bin, "-m", model, "-f", file, "-l", language, "-nt", "-np"], {
    stdout: "pipe",
    stderr: "pipe",
  })
  const output = await new Response(process.stdout).text()
  await process.exited
  await rm(file, { force: true })
  return output.trim()
}

export async function speak(
  options: BackendOptions,
  input: { text: string; lang: string },
): Promise<Uint8Array> {
  if (resolveBackend(options) === "echo") return silentWav()

  const pack = pickVoicePack(options.catalog, input.lang)
  if (!pack) throw new Error(`no text-to-speech pack for ${input.lang}`)
  const bin = options.piperBin ?? Bun.which("piper")
  if (!bin) throw new Error("piper not found")
  const model = join(options.dataDir, "packs", pack.id, pack.files[0].url.split("/").pop()!)
  if (!(await Bun.file(model).exists())) throw new Error(`voice model not installed: ${pack.id}`)

  const file = join(tmpdir(), `voice-${crypto.randomUUID()}.wav`)
  const process = Bun.spawn([bin, "--model", model, "--output_file", file], {
    stdin: "pipe",
    stdout: "ignore",
    stderr: "pipe",
  })
  process.stdin.write(input.text)
  await process.stdin.end()
  const code = await process.exited
  if (code !== 0) throw new Error(`piper exited with ${code}`)
  const wav = new Uint8Array(await Bun.file(file).arrayBuffer())
  await rm(file, { force: true })
  return wav
}
