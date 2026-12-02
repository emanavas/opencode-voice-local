/**
 * Builds catalog.json from Hugging Face metadata.
 * SHA-256 for LFS files comes from the LFS oid; sidecar JSON files are small, so they are downloaded and hashed.
 */
import { createHash } from "node:crypto"

const HF = "https://huggingface.co"
const PIPER_REPO = "rhasspy/piper-voices"
const WHISPER_REPO = "ggerganov/whisper.cpp"

const languages = [
  { locale: "en-US", prefix: "en/en_US", name: "English (US)" },
  { locale: "es-ES", prefix: "es/es_ES", name: "Español (España)" },
  { locale: "zh-CN", prefix: "zh/zh_CN", name: "中文" },
  { locale: "hi-IN", prefix: "hi/hi_IN", name: "हिन्दी" },
  { locale: "fr-FR", prefix: "fr/fr_FR", name: "Français" },
  { locale: "ar-SA", prefix: "ar/ar_JO", name: "العربية" },
  { locale: "pt-BR", prefix: "pt/pt_BR", name: "Português (Brasil)" },
  { locale: "ru-RU", prefix: "ru/ru_RU", name: "Русский" },
  { locale: "de-DE", prefix: "de/de_DE", name: "Deutsch" },
  { locale: "ja-JP", prefix: "ja/ja_JP", name: "日本語" },
]

type HfFile = {
  path: string
  size: number
  lfs?: { oid: string; size: number } | null
}

const json = async <T>(url: string): Promise<T> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return (await response.json()) as T
}

const sha256 = async (buffer: ArrayBuffer) => createHash("sha256").update(Buffer.from(buffer)).digest("hex")

const fileEntry = async (repo: string, file: HfFile) => {
  const url = `${HF}/${repo}/resolve/main/${file.path}`
  if (file.lfs?.oid) {
    return { url, sha256: file.lfs.oid, size: file.lfs.size }
  }
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  const body = await response.arrayBuffer()
  return { url, sha256: await sha256(body), size: body.byteLength }
}

const whisper = await json<HfFile[]>(`${HF}/api/models/${WHISPER_REPO}/tree/main`)
const whisperPacks = await Promise.all(
  [
    { id: "stt-whisper-turbo", file: "ggml-large-v3-turbo-q5_0.bin", name: "Whisper large-v3-turbo" },
    { id: "stt-whisper-small", file: "ggml-small-q5_1.bin", name: "Whisper small" },
    { id: "stt-whisper-base", file: "ggml-base-q5_1.bin", name: "Whisper base" },
  ].map(async (pack) => {
    const found = whisper.find((file) => file.path === pack.file)
    if (!found) throw new Error(`Missing whisper model ${pack.file}`)
    return {
      id: pack.id,
      kind: "stt" as const,
      engine: "whisper",
      language: "multi",
      name: pack.name,
      license: "MIT",
      licenseUrl: "https://github.com/openai/whisper/blob/main/LICENSE",
      files: [await fileEntry(WHISPER_REPO, found)],
    }
  }),
)

const ttsPacks = await Promise.all(
  languages.map(async (language) => {
    const files = await json<HfFile[]>(
      `${HF}/api/models/${PIPER_REPO}/tree/main/${language.prefix}?recursive=true`,
    )
    const onnx = files.filter((file) => file.path.endsWith(".onnx"))
    const medium = onnx.filter((file) => file.path.includes("/medium/"))
    const voice = (medium.length ? medium : onnx)[0]
    if (!voice) throw new Error(`No Piper voice for ${language.locale}`)
    const sidecar = files.find((file) => file.path === `${voice.path}.json`)
    if (!sidecar) throw new Error(`No config for ${voice.path}`)
    const folder = voice.path.split("/").slice(0, 4).join("/")
    return {
      id: `tts-${language.locale}`,
      kind: "tts" as const,
      engine: "piper",
      language: language.locale,
      name: language.name,
      license: "See Piper voice model card",
      licenseUrl: `${HF}/${PIPER_REPO}/tree/main/${folder}`,
      files: [await fileEntry(PIPER_REPO, voice), await fileEntry(PIPER_REPO, sidecar)],
    }
  }),
)

const catalog = {
  version: 1,
  generatedAt: new Date().toISOString(),
  packs: [...whisperPacks, ...ttsPacks],
}

await Bun.write(new URL("../catalog.json", import.meta.url), JSON.stringify(catalog, null, 2) + "\n")
console.log(`wrote ${catalog.packs.length} packs`)
