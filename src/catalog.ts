import type { Catalog, Pack } from "./types"

const HEX = /^[a-f0-9]{64}$/

export function validateCatalog(value: unknown): Catalog {
  if (!value || typeof value !== "object") throw new Error("catalog: expected an object")
  const catalog = value as Catalog
  if (catalog.version !== 1) throw new Error("catalog: unsupported version")
  if (!Array.isArray(catalog.packs)) throw new Error("catalog: packs must be an array")

  const ids = new Set<string>()
  for (const pack of catalog.packs) validatePack(pack, ids)
  return catalog
}

function validatePack(pack: Pack, ids: Set<string>) {
  if (!pack.id || typeof pack.id !== "string") throw new Error("pack: missing id")
  if (ids.has(pack.id)) throw new Error(`pack: duplicate id ${pack.id}`)
  ids.add(pack.id)
  if (pack.kind !== "stt" && pack.kind !== "tts") throw new Error(`pack ${pack.id}: invalid kind`)
  if (!pack.language) throw new Error(`pack ${pack.id}: missing language`)
  if (!Array.isArray(pack.files) || pack.files.length === 0) throw new Error(`pack ${pack.id}: no files`)

  for (const file of pack.files) {
    const url = new URL(file.url)
    if (url.protocol !== "https:") throw new Error(`pack ${pack.id}: file must be https`)
    if (!HEX.test(file.sha256)) throw new Error(`pack ${pack.id}: invalid sha256`)
    if (!Number.isInteger(file.size) || file.size <= 0) throw new Error(`pack ${pack.id}: invalid size`)
  }
}

export async function loadCatalog(source: string): Promise<Catalog> {
  const response = source.startsWith("http") ? await fetch(source) : new Response(await Bun.file(source).text())
  if (!response.ok) throw new Error(`catalog: ${response.status}`)
  return validateCatalog(await response.json())
}

export function findPack(catalog: Catalog, id: string) {
  return catalog.packs.find((pack) => pack.id === id)
}

export function pickVoicePack(catalog: Catalog, language: string) {
  return catalog.packs.find((pack) => pack.kind === "tts" && pack.language === language)
}

export function pickSttPack(catalog: Catalog) {
  return (
    catalog.packs.find((pack) => pack.id === "stt-whisper-turbo") ??
    catalog.packs.find((pack) => pack.kind === "stt")
  )
}
