"""The Voice Shop: a loopback-only, stateless web app. Start with python server.py."""
import asyncio
import base64
import binascii
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, closing
import json
import logging
import threading
import re
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from audio_io import AudioError, read_wave
from engine import Engine
from models import MODELS, ROOT, installed

HOST = "127.0.0.1"
PORT = 8765
engine = Engine()


@asynccontextmanager
async def lifespan(app):
    # Keep MLX and its GPU streams on the same thread across turns.
    with ThreadPoolExecutor(1, thread_name_prefix="voice") as pool:
        app.state.pool = pool
        app.state.preparing = False
        if getattr(app.state, "preload", False) and all(map(installed, MODELS)):
            app.state.preparing = True
            future = asyncio.get_running_loop().run_in_executor(pool, engine.prepare)
            future.add_done_callback(prepared)
        yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None,
              max_body_size=2_100_000)


def prepared(future):
    app.state.preparing = False
    if not future.cancelled() and (exc := future.exception()):
        # The regular endpoints can still load on demand.
        logging.warning("Preload skipped (%s)", type(exc).__name__)


def error(status, detail):
    return JSONResponse({"detail": detail}, status_code=status)


@app.middleware("http")
async def local_only(request: Request, call_next):
    headers = request.headers
    host = headers.get("host", "").lower()
    if not re.fullmatch(r"(localhost|127\.0\.0\.1)(:\d+)?", host):
        return error(403, "Open this app through localhost.")
    if request.method != "GET":
        if (headers.get("origin") != f"http://{host}" or headers.get("x-timbre") != "1"
                or headers.get("sec-fetch-site", "same-origin") != "same-origin"):
            return error(403, "Use this app from the local studio tab.")
        length = headers.get("content-length", "")
        if not length.isdecimal() or len(length) > 8 or int(length) > 2_100_000:
            return error(413, "Please use a shorter clip.")
    response = await call_next(request)
    response.headers.update({
        "Cache-Control": "no-store",
        "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": ("default-src 'self'; style-src 'self' 'unsafe-inline'; "
                                    "media-src 'self' blob:; frame-ancestors 'none'; "
                                    "object-src 'none'; base-uri 'none'; form-action 'none'"),
    })
    return response


@app.exception_handler(RequestValidationError)
async def malformed(request, exc):
    return error(422, "Check your message or recording and try again.")


@app.exception_handler(AudioError)
async def invalid_audio(request, exc):
    return error(422, str(exc))


async def run_model(fn, *args):
    try:
        return await asyncio.get_running_loop().run_in_executor(app.state.pool, fn, *args)
    except AudioError:
        raise
    except Exception as exc:
        # Never include user messages, transcripts, or audio in logs.
        logging.error("Local %s error (%s)", fn.__name__, type(exc).__name__)
        raise AudioError(f"Couldn’t run {fn.__name__}. Check setup and close memory-heavy apps.") from exc


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Turn(Input):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=600)


class Persona(Input):
    role: Literal["Custom", "Girlfriend", "Friend", "Teacher", "Life Coach", "Motivator", "Narrator"] = "Custom"
    prompt: str = Field(default="", max_length=1200)
    name: str = Field(default="", max_length=48)
    traits: str = Field(default="", max_length=160)
    behavior: str = Field(default="", max_length=400)


class Chat(Input):
    persona: Persona | None = None
    messages: list[Turn] = Field(min_length=1, max_length=13)


class Speech(Input):
    consent: StrictBool
    audio: str = Field(min_length=1, max_length=1_930_000)
    transcript: str = Field(min_length=1, max_length=1000)
    text: str = Field(min_length=1, max_length=360)


@app.get("/api/status")
async def status():
    return {"models": {key: installed(key) for key in MODELS}, "preparing": app.state.preparing}


@app.post("/api/transcribe")
async def recognize(request: Request, reference: bool = False):
    samples = read_wave(await request.body(), reference=reference)
    return {"text": await run_model(engine.transcribe, samples)}


@app.post("/api/reply")
async def reply(chat: Chat):
    messages = [message.model_dump() for message in chat.messages]
    if messages[-1]["role"] != "user":
        raise AudioError("End your conversation with a question or message.")
    if chat.persona:
        return {"text": await run_model(engine.reply, messages, chat.persona.model_dump(exclude_unset=True))}
    return {"text": await run_model(engine.reply, messages)}


async def speech_stream(ref, transcript, text):
    """One pool job owns MLX for the whole utterance, including cancellation.

    Model output is bounded to 360 codec frames. Send each block to the loop
    as it arrives without blocking the GPU thread on the browser.
    """
    loop = asyncio.get_running_loop()
    events = asyncio.Queue()
    stopped = threading.Event()

    def emit(**event):
        line = json.dumps(event, separators=(",", ":")).encode() + b"\n"
        loop.call_soon_threadsafe(events.put_nowait, line)

    def produce():
        try:
            if stopped.is_set():
                return
            with closing(engine.stream_speech(ref, transcript, text)) as frames:
                for frame in frames:
                    if stopped.is_set():
                        return
                    emit(pcm=base64.b64encode(frame).decode("ascii"))
            emit(done=True)
        except AudioError as exc:
            emit(error=str(exc))
        except Exception as exc:
            logging.error("Speech stream failed (%s)", type(exc).__name__)
            emit(error="Voice interrupted. Try generating the audio again.")
        finally:
            loop.call_soon_threadsafe(events.put_nowait, None)

    worker = loop.run_in_executor(app.state.pool, produce)
    try:
        while (event := await events.get()) is not None:
            yield event
    finally:
        stopped.set()
        worker.cancel()  # removes a queued request; running jobs observe stopped


@app.post("/api/speak")
async def speak(speech: Speech, stream: bool = False):
    if not speech.consent:
        return error(403, "Use your own voice or get the speaker’s permission first.")
    try:
        raw = base64.b64decode(speech.audio, validate=True)
    except (binascii.Error, ValueError):
        return error(422, "Invalid sample. Please upload it again.")
    ref = read_wave(raw, reference=True)
    if stream:
        return StreamingResponse(speech_stream(ref, speech.transcript, speech.text),
                                 media_type="application/x-ndjson")
    wav = await run_model(engine.speak, ref, speech.transcript, speech.text)
    return Response(wav, media_type="audio/wav",
                    headers={"Content-Disposition": 'inline; filename="AI-generated.wav"'})


app.mount("/", StaticFiles(directory=ROOT / "web", html=True), name="studio")

if __name__ == "__main__":
    import uvicorn
    app.state.preload = True
    print(f"The Voice Shop · http://{HOST}:{PORT}", flush=True)
    uvicorn.run(app, host=HOST, port=PORT, access_log=False, proxy_headers=False)
