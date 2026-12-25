"""The web client converts media to mono 24 kHz PCM. No upload files on disk."""
import io
import wave
import struct

import numpy as np

RATE = 24000
MAX_SECONDS = 30


class AudioError(ValueError):
    pass


def read_wave(data: bytes, *, reference: bool = False) -> np.ndarray:
    try:
        with wave.open(io.BytesIO(data), "rb") as src:
            if (src.getframerate(), src.getnchannels(), src.getsampwidth()) != (RATE, 1, 2):
                raise AudioError("Please choose a mono 24 kHz PCM WAV.")
            n = src.getnframes()
            if n > MAX_SECONDS * RATE:
                raise AudioError("Use a clip up to 30 seconds long.")
            if n < (4 if reference else 0.4) * RATE:
                raise AudioError("Use at least 4 seconds of speech." if reference
                                 else "Try a slightly longer message.")
            raw = src.readframes(n)
            if len(raw) != 2 * n:
                raise AudioError("Incomplete audio. Try another recording.")
    except (EOFError, wave.Error, struct.error, OSError, OverflowError) as exc:
        raise AudioError("The recording could not be read. Try another file.") from exc
    samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768
    peak = np.abs(samples).max()
    if peak < 0.004 or np.sqrt(np.mean(samples ** 2)) < 0.0006:
        raise AudioError("I couldn’t hear a voice. Move closer to the mic and try again.")
    return samples * min(0.9 / float(peak), 12.0)


def write_wave(samples, rate: int) -> bytes:
    audio = np.asarray(samples, dtype=np.float32).reshape(-1)
    if audio.size < rate // 8 or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 0.001:
        raise AudioError("No usable speech came back. Try a clearer sample.")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        out.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
    return buf.getvalue()
