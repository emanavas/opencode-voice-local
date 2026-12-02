import { afterEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { validateCatalog } from "../src/catalog"
import { installPack, isInstalled } from "../src/install"
import { createServer } from "../src/server"
import type { Catalog, Pack } from "../src/types"

const dirs: string[] = []
const temp = async () => {
  const dir = await mkdtemp(join(tmpdir(), "voice-test-"))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const pack = (overrides: Partial<Pack> = {}): Pack => ({
  id: "tts-es-ES",
  kind: "tts",
  engine: "piper",
  language: "es-ES",
  name: "Español",
  license: "MIT",
  files: [
    {
      url: "https://example.com/voice.onnx",
      sha256: "a".repeat(64),
      size: 10,
    },
  ],
  ...overrides,
})

describe("catalog", () => {
  test("accepts a valid catalog", () => {
    const catalog: Catalog = { version: 1, packs: [pack()] }
    expect(validateCatalog(catalog).packs).toHaveLength(1)
  })

  test("rejects an invalid hash", () => {
    const catalog = { version: 1, packs: [pack({ files: [{ url: "https://example.com/a", sha256: "abc", size: 1 }] })] }
    expect(() => validateCatalog(catalog)).toThrow("invalid sha256")
  })

  test("rejects duplicate ids", () => {
    const catalog = { version: 1, packs: [pack(), pack()] }
    expect(() => validateCatalog(catalog)).toThrow("duplicate id")
  })
})

describe("install", () => {
  test("downloads, verifies and installs a pack", async () => {
    const bytes = new TextEncoder().encode("voice model bytes")
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const source = Bun.serve({ port: 0, fetch: () => new Response(bytes) })
    const dataDir = await temp()

    try {
      const installed = await installPack(
        pack({ files: [{ url: `http://127.0.0.1:${source.port}/voice.onnx`, sha256, size: bytes.byteLength }] }),
        dataDir,
      )
      expect(installed.files).toEqual(["voice.onnx"])
      expect(await isInstalled(dataDir, "tts-es-ES")).toBe(true)
      expect(new TextDecoder().decode(await Bun.file(join(dataDir, "packs", "tts-es-ES", "voice.onnx")).arrayBuffer())).toBe(
        "voice model bytes",
      )
    } finally {
      source.stop()
    }
  })

  test("rejects a tampered file and installs nothing", async () => {
    const bytes = new TextEncoder().encode("real bytes")
    const source = Bun.serve({ port: 0, fetch: () => new Response(new TextEncoder().encode("other bytes")) })
    const dataDir = await temp()

    try {
      await expect(
        installPack(
          pack({
            files: [{ url: `http://127.0.0.1:${source.port}/voice.onnx`, sha256: createHash("sha256").update(bytes).digest("hex"), size: 10 }],
          }),
          dataDir,
        ),
      ).rejects.toThrow()
      expect(await isInstalled(dataDir, "tts-es-ES")).toBe(false)
    } finally {
      source.stop()
    }
  })
})

describe("server", () => {
  test("serves health, packs, transcribe and speak with the echo backend", async () => {
    const dataDir = await temp()
    const server = createServer({ catalog: { version: 1, packs: [pack()] }, dataDir, backend: "echo" })
    const base = `http://127.0.0.1:${server.port}`

    try {
      expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ ok: true, backend: "echo", total: 1 })

      const packs = (await (await fetch(`${base}/packs`)).json()) as { packs: Array<{ id: string; installed: boolean }> }
      expect(packs.packs[0]).toMatchObject({ id: "tts-es-ES", installed: false })

      const transcribed = (await (
        await fetch(`${base}/transcribe?lang=es-ES`, { method: "POST", body: new Uint8Array([1, 2, 3, 4]) })
      ).json()) as { text: string }
      expect(transcribed.text).toContain("4 bytes")

      const speech = await fetch(`${base}/speak`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "hola", lang: "es-ES" }),
      })
      expect(speech.status).toBe(200)
      expect(speech.headers.get("content-type")).toContain("audio/wav")
      const wav = new Uint8Array(await speech.arrayBuffer())
      expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF")
    } finally {
      server.stop()
    }
  })
})
