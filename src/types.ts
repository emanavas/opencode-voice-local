export type PackFile = {
  url: string
  sha256: string
  size: number
}

export type PackKind = "stt" | "tts"

export type Pack = {
  id: string
  kind: PackKind
  engine: string
  language: string
  name: string
  license: string
  licenseUrl?: string
  files: PackFile[]
}

export type Catalog = {
  version: number
  generatedAt?: string
  packs: Pack[]
}

export type InstallState = {
  status: "idle" | "installing" | "installed" | "error"
  received: number
  total: number
  error?: string
}
