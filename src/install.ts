import { createHash } from "node:crypto"
import { mkdir, readdir, rename, rm } from "node:fs/promises"
import { basename, join } from "node:path"
import type { Pack } from "./types"

export async function hashFile(path: string) {
  const hash = createHash("sha256")
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk)
  return hash.digest("hex")
}

export async function installPack(
  pack: Pack,
  dataDir: string,
  onProgress?: (received: number) => void,
) {
  const root = join(dataDir, "packs", pack.id)
  const downloads = join(dataDir, "downloads")
  await mkdir(root, { recursive: true })
  await mkdir(downloads, { recursive: true })

  let received = 0
  const files: string[] = []

  for (const file of pack.files) {
    const name = basename(new URL(file.url).pathname)
    const target = join(root, name)

    if ((await Bun.file(target).exists()) && (await hashFile(target)) === file.sha256) {
      files.push(name)
      received += file.size
      onProgress?.(received)
      continue
    }

    const partial = join(downloads, `${crypto.randomUUID()}-${name}`)
    const response = await fetch(file.url)
    if (!response.ok) throw new Error(`download failed ${response.status} for ${file.url}`)

    const sink = Bun.file(partial).writer()
    const hash = createHash("sha256")
    let size = 0

    for await (const chunk of response.body!) {
      const bytes = chunk as Uint8Array
      hash.update(bytes)
      sink.write(bytes)
      size += bytes.byteLength
      onProgress?.(received + size)
    }
    await sink.end()

    if (size !== file.size) {
      await rm(partial, { force: true })
      throw new Error(`${name}: size mismatch, expected ${file.size} got ${size}`)
    }
    if (hash.digest("hex") !== file.sha256) {
      await rm(partial, { force: true })
      throw new Error(`${name}: sha256 mismatch`)
    }

    await rename(partial, target)
    files.push(name)
    received += size
  }

  await Bun.write(join(root, "pack.json"), JSON.stringify({ ...pack, installedAt: new Date().toISOString() }, null, 2))
  return { id: pack.id, dir: root, files }
}

export async function isInstalled(dataDir: string, id: string) {
  return Bun.file(join(dataDir, "packs", id, "pack.json")).exists()
}

export async function installedPacks(dataDir: string) {
  const root = join(dataDir, "packs")
  if (!(await Bun.file(root).exists())) return []
  const entries = await readdir(root, { withFileTypes: true })
  const ids = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  const result: string[] = []
  for (const id of ids) if (await isInstalled(dataDir, id)) result.push(id)
  return result
}

export async function removePack(dataDir: string, id: string) {
  await rm(join(dataDir, "packs", id), { recursive: true, force: true })
}

export function packFile(dataDir: string, pack: Pack) {
  return join(dataDir, "packs", pack.id, basename(new URL(pack.files[0].url).pathname))
}
