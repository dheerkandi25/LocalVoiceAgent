"""On-device inference. Call the engine from one dedicated thread."""
import os
import re

import numpy as np

from audio_io import AudioError, write_wave
from models import folder, installed

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

GUIDE = """You are Timbre, an AI voice companion in a local app. Have a natural spoken
conversation with the user. Be helpful, curious and specific. Answer directly in one or
two short sentences, ideally under 30 words. Use ordinary spoken words and punctuation.
No markdown, headings, stage directions or emoji. Avoid repeating the user's message.
Never claim to be the real person whose sound the user selected. If asked, explain
that you are an AI using a reference voice. You have no access to the speaker's
private life, beliefs or memories. Answer in the user's language."""


def clean_reply(text):
    text = re.sub(r"<think>.*?(?:</think>|$)", "", text, flags=re.S)
    text = " ".join(re.sub(r"[*#_`]", "", text).split())
    if not text:
        raise AudioError("The assistant had no reply. Try rephrasing your message.")
    if len(text) <= 320:
        return text
    short = text[:320]
    stop = max(short.rfind(c) for c in ".!?。！？")
    return short[:stop + 1] if stop > 40 else short.rsplit(" ", 1)[0] + "…"


class Engine:
    chat = None
    voice = None

    @staticmethod
    def check(key):
        if not installed(key):
            raise AudioError("Local model missing. Run the setup script and try again.")

    def transcribe(self, audio):
        self.check("listen")
        from scipy.signal import resample_poly
        import mlx_whisper

        result = mlx_whisper.transcribe(
            resample_poly(audio, 2, 3).astype(np.float32),
            path_or_hf_repo=str(folder("listen")), temperature=0.0,
            condition_on_previous_text=False, verbose=None,
        )
        text = result["text"].strip()
        if not text:
            raise AudioError("No speech detected. Please record a clear phrase.")
        return text

    def reply(self, messages):
        self.check("reply")
        from mlx_lm import load, generate
        from mlx_lm.sample_utils import make_sampler

        if self.chat is None:
            self.chat = load(str(folder("reply")))
        model, tokenizer = self.chat
        prompt = tokenizer.apply_chat_template(
            [{"role": "system", "content": GUIDE}, *messages],
            tokenize=False, add_generation_prompt=True,
        )
        return clean_reply(generate(model, tokenizer, prompt=prompt, max_tokens=110,
                                    sampler=make_sampler(temp=0.65, top_p=0.9), verbose=False))

    def speak(self, audio, transcript, text):
        self.check("speak")
        import mlx.core as mx
        from mlx_audio.tts.utils import load_model

        if self.voice is None:
            self.voice = load_model(str(folder("speak")))
        try:
            parts = []
            for chunk in self.voice.generate(
                text=" ".join(text.split()), ref_audio=mx.array(audio),
                ref_text=transcript.strip(), lang_code="auto", verbose=False,
                max_tokens=360, temperature=0.75, repetition_penalty=1.5,
            ):
                parts.append(np.asarray(chunk.audio).reshape(-1))
            if not parts:
                raise AudioError("No speech generated. Check the sample transcript.")
            return write_wave(np.concatenate(parts), int(self.voice.sample_rate))
        finally:
            # MLX Audio can retain reference codes between requests. Keep no profile.
            getattr(self.voice, "_icl_cache", {}).clear()
            mx.clear_cache()
