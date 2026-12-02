# opencode-voice-local

Local speech worker for OpenCode. It serves Whisper transcription and Piper speech, and installs language packs on demand, so the OpenCode web and desktop clients share one voice configuration without cloud keys.

## Topology

```text
OpenCode client (web/desktop)
        │  HTTP
        ▼
OpenCode server ── voice settings ──► worker :49376
                                        ├─ /transcribe  (WAV in, text out)
                                        ├─ /speak       (text in, WAV out)
                                        └─ /packs       (catalog + install)
                                              │
                                              ▼
                                   packs/ (Whisper, Piper)
```

## Quick start

```bash
bun install
bun run catalog            # regenerate catalog.json from Hugging Face metadata
VOICE_PORT=49376 VOICE_BACKEND=echo bun start
```

Endpoints:

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | status, resolved backend, installed count |
| GET | `/packs` | catalog with size, license, installed and progress |
| POST | `/packs/install` | `{ "id": "tts-es-ES" }`; downloads, verifies SHA-256, installs |
| DELETE | `/packs/{id}` | removes an installed pack |
| POST | `/transcribe?lang=es-ES` | raw audio body, returns `{ text }` |
| POST | `/speak` | `{ "text": "...", "lang": "es-ES" }`, returns `audio/wav` |

Set `VOICE_TOKEN` to require a bearer token, and `VOICE_CORS` to restrict the origin.

## Language packs

`catalog.json` is generated from real Hugging Face metadata: the LFS oid is the SHA-256, and sidecar files are downloaded and hashed. Every install verifies size and SHA-256 before the atomic rename.

| Locale | Voice |
| --- | --- |
| en-US | Piper amy medium |
| es-ES | Piper davefx medium |
| zh-CN | Piper chaowen medium |
| hi-IN | Piper pratham medium |
| fr-FR | Piper mls medium |
| ar-SA | Piper clartts medium |
| pt-BR | Piper cadu medium |
| ru-RU | Piper denis medium |
| de-DE | Piper kerstin medium |
| ja-JP | Piper hi_fi_captain medium |

Speech-to-text packs: `stt-whisper-turbo` (574 MB), `stt-whisper-small` (190 MB), `stt-whisper-base` (59 MB).

Each pack carries its license and a link to the upstream model card.

## Hex backend

Hex (MIT, by Anomaly) can transcribe headlessly on the server. Install it, download a model, then point the worker at its binary:

```bash
hex model install
VOICE_STT_ENGINE=hex HEX_BIN=$HOME/.local/bin/hex bun start
```

It is slower than whisper.cpp but more accurate on Spanish in our tests (8 s audio: 5.0 s vs 1.4 s). Default stays `whisper`.

## Streaming dictation

`stream/vosk_server.py` serves WebSocket dictation on port 49378: Vosk emits partial text while you speak, and on `{"type":"stop"}` the buffered PCM goes to the worker for a Whisper final pass.

```bash
python3 -m venv venv && venv/bin/pip install vosk websockets
STREAM_PORT=49378 VOICE_WORKER_URL=http://127.0.0.1:49376 venv/bin/python stream/vosk_server.py
```

Protocol: 16 kHz mono PCM16 binary frames in, JSON `partial`/`final`/`error` out. Models live under `VOSK_MODEL_ES` (default `~/voice-tools/vosk-models/vosk-model-small-es-0.42`).

## Backends

- `echo`: development backend, returns a test transcript and a silent WAV. Used by the tests.
- `auto`: picks each capability on its own. `piper` speaks when it is on `PATH` and its voice pack is installed; `whisper-cli` transcribes when available. Anything missing falls back to `echo`.
- `command`: requires both binaries and fails loudly otherwise.

```bash
VOICE_BACKEND=command WHISPER_BIN=/usr/local/bin/whisper-cli PIPER_BIN=/usr/local/bin/piper bun start
```

## Tests

```bash
bun test
```

Covers catalog validation, download + SHA-256 verification, tamper rejection, and the HTTP endpoints.

## License

MIT.
