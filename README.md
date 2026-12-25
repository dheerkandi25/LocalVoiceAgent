# Timbre

A local voice agent for Apple Silicon Macs. Upload an authorized voice sample, check its transcript and talk to an AI that answers in a similar voice. You can speak hands-free, edit a microphone transcript or type a message. No API keys or paid inference services are needed.

![Timbre voice studio before adding a recording](docs/studio.png)

## Get started

Use a native Apple Silicon terminal, Python 3.11 or [uv](https://docs.astral.sh/uv/), and a recent version of Chrome. Tested on a Mac with 16 GB of unified memory. Allow roughly 8 GB free for installation and caches. Internet access is needed to get dependencies and model weights.

1. Clone this repository and open its directory.
2. Double-click **setup.command** once or run the setup command below. This creates a private Python environment and downloads about 5 GB of models.
3. Double-click **Timbre.command** to start the local server and open the app. Leave the Terminal window running. Press Control-C there to shut it down.

```sh
git clone https://github.com/dheerkandi25/LocalVoiceAgent.git
cd LocalVoiceAgent
./setup.command
./Timbre.command
```

For manual startup, run `.venv/bin/python server.py` and open [the local studio](http://127.0.0.1:8765). This build requires Apple Metal. Remote sessions and restricted sandboxes may have no GPU access.

## Have a conversation

1. Choose **Record a sample**, select a file or drop it on the page. Use your own voice or a speaker who has explicitly agreed to synthetic speech. Record 10–20 seconds of one speaker in a quiet room. The app accepts 4–30 seconds and up to 20 MB. WAV, MP3 and M4A work when your browser can decode them.
2. Play the sample and correct the transcript until it matches the recording. Confirm permission and select **Use this voice**. Try **Preview AI voice** before starting a conversation.
3. Type a message and press Enter. For voice input, tap the microphone, speak, and tap again. Review the transcript and send it.
4. For a spoken conversation, turn on **Hands-free**. Start speaking when the status reads **Listening**. Pause for about 1.3 seconds to send. The microphone stops while the agent responds and reopens after playback. Use **Stop**, Escape or the hands-free switch to end the session. Headphones help in noisy rooms.
5. Choose **New chat** to forget the conversation and keep the current sample. **Remove** clears both. Refreshing the page also clears the session.

## What the app does

- The browser decodes recordings, mixes channels to mono and resamples to 24 kHz. A request carries a short PCM WAV over loopback. The original file stays in the browser.
- [Whisper Base](https://huggingface.co/mlx-community/whisper-base-mlx) transcribes speech. The browser lets you correct the reference and manual message transcripts.
- [Qwen3 4B Instruct](https://huggingface.co/mlx-community/Qwen3-4B-Instruct-2507-4bit) receives up to 13 recent messages and writes a short response. It receives the conversation separately from the reference transcript.
- [Qwen3-TTS Base](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16) uses the actual reference waveform, matching transcript and new reply text to generate speech via [MLX Audio](https://github.com/Neywa-Labs/mlx-audio). It uses the clip as a reference at generation time without training a model for each speaker.
- The server serializes inference on one worker to avoid overlapping GPU requests. The app displays the text first, then plays the synthesized WAV. Each answer has its own replay control.

## Privacy and limits

This is a single-user local app. Keep it on loopback. Do not forward the port or expose it on a public network. It has no online accounts or authentication. The permission checkbox records your confirmation for the current session only and cannot independently verify a speaker's identity. Disclose that the output is AI-generated. Never pass it off as a real recording of someone's words.

Model files stay under the ignored `models/` directory. The server uses local-only model paths and disables Hugging Face networking during inference. The application does not write recordings, transcripts or chat history to disk. Browser memory, temporary operating system storage and requests already executing may outlive a click on Remove. An interrupted generation can finish on the GPU, but the UI discards the result. Closing the server releases its models.

Speech is turn-based. The initial reply can take tens of seconds while models load. A longer answer takes longer to synthesize. The agent approximates a vocal sound. It has no knowledge of the original speaker's memories, personality or views. Recognition, voice similarity and model answers can be wrong. English is the tested language.

## Troubleshooting

- **No microphone** — Use the local address above. Check Microphone access in browser settings and macOS System Settings. Typing still works.
- **Misheard words** — Edit the sample transcript. Use the manual mic instead of hands-free for messages that need correction.
- **Long initial delay** — Wait for the models to load and close memory-heavy apps. If the text appears without speech, try Generate audio again.
- **Incomplete model download** — Run setup again. Interrupted downloads can resume. If a model is corrupted, rename its directory under `models/` before retrying.
- **Playback blocked** — Allow sound for the local site, then press Play reply.

## Verification

The first command uses tones and stubbed inference. The optional browser test requires a running server and Chrome. It uses a fake microphone, mutes audio output and exercises the real models. Provide two authorized or synthetic WAV files. Use a 4–30 second reference and a short mono 16-bit PCM question with a clear start. The browser test reads those files locally.

```sh
.venv/bin/python -m unittest discover -s tests -v
uv run --no-project --with playwright python tests/browser_smoke.py /path/to/reference.wav /path/to/question.wav
```

This repository contains the app and setup scripts. Model weights are downloaded from the linked projects under their respective licenses.
