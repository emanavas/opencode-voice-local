"""Streaming dictation: Vosk partials, Whisper final.

The browser sends 16 kHz mono PCM16 over WebSocket. Vosk emits partial text as it arrives;
on {"type":"stop"} the buffered audio is sent to the voice worker for a Whisper final pass.
"""
import asyncio
import io
import json
import os
import time
import urllib.parse
import urllib.request
import wave

import websockets
from vosk import KaldiRecognizer, Model, SetLogLevel

SetLogLevel(-1)

HOST = os.getenv("STREAM_HOST", "127.0.0.1")
PORT = int(os.getenv("STREAM_PORT", "49378"))
WORKER = os.getenv("VOICE_WORKER_URL", "http://127.0.0.1:49376")
MODELS = {
    "es": os.getenv("VOSK_MODEL_ES", "/home/snavas/voice-tools/vosk-models/vosk-model-small-es-0.42"),
}
SAMPLE_RATE = 16000
MAX_SECONDS = 120

_models: dict[str, Model] = {}


def load_model(lang: str) -> Model:
    key = lang.split("-")[0].lower()
    path = MODELS.get(key)
    if not path or not os.path.isdir(path):
        raise ValueError(f"no streaming model for {lang}")
    if key not in _models:
        _models[key] = Model(path)
    return _models[key]


def to_wav(pcm: bytes) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(SAMPLE_RATE)
        output.writeframes(pcm)
    return buffer.getvalue()


def whisper_final(pcm: bytes, lang: str) -> str:
    request = urllib.request.Request(
        f"{WORKER}/transcribe?lang={urllib.parse.quote(lang)}",
        data=to_wav(pcm),
        headers={"content-type": "audio/wav"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response).get("text", "")


async def handler(websocket):
    query = urllib.parse.parse_qs(urllib.parse.urlparse(websocket.request.path).query)
    lang = (query.get("lang") or ["es-ES"])[0]
    try:
        recognizer = KaldiRecognizer(load_model(lang), SAMPLE_RATE)
    except ValueError as error:
        await websocket.send(json.dumps({"type": "error", "error": str(error)}))
        return

    pcm = bytearray()
    last_sent = 0.0
    last_text = ""

    try:
        async for message in websocket:
            if isinstance(message, bytes):
                pcm.extend(message)
                limit = SAMPLE_RATE * 2 * MAX_SECONDS
                if len(pcm) > limit:
                    del pcm[: len(pcm) - limit]

                if recognizer.AcceptWaveform(message):
                    text = json.loads(recognizer.Result()).get("text", "")
                else:
                    text = json.loads(recognizer.PartialResult()).get("partial", "")

                now = time.time()
                if text and text != last_text and now - last_sent >= 0.15:
                    await websocket.send(json.dumps({"type": "partial", "text": text}))
                    last_text = text
                    last_sent = now
                continue

            data = json.loads(message)
            if data.get("type") != "stop":
                continue

            final = json.loads(recognizer.FinalResult()).get("text", "")
            if pcm:
                try:
                    final = await asyncio.to_thread(whisper_final, bytes(pcm), lang)
                except Exception as error:
                    final = final or f"error: {error}"
            await websocket.send(json.dumps({"type": "final", "text": final}))
            pcm.clear()
            last_text = ""
            recognizer = KaldiRecognizer(load_model(lang), SAMPLE_RATE)
    except websockets.ConnectionClosed:
        return


async def main():
    async with websockets.serve(handler, HOST, PORT, max_size=None):
        print(f"vosk stream listening on ws://{HOST}:{PORT}", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
