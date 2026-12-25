"""Download model data explicitly. The server itself uses only local files."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SPEECH = "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16"
CHAT = "mlx-community/Qwen3-4B-Instruct-2507-4bit"
EAR = "mlx-community/whisper-base-mlx"
MODELS = {"listen": EAR, "reply": CHAT, "speak": SPEECH}


def folder(key):
    return ROOT / "models" / MODELS[key].split("/")[-1]


def installed(key):
    path = folder(key)
    return ((path / ".complete").is_file() and (path / "config.json").is_file()
            and (any(path.glob("*.safetensors")) or (path / "weights.npz").is_file()))


def download():
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    from huggingface_hub import snapshot_download

    for key, repo in MODELS.items():
        if installed(key):
            print(f"Ready: {repo}", flush=True)
            continue
        print(f"Downloading {repo}", flush=True)
        snapshot_download(repo_id=repo, local_dir=folder(key), max_workers=3,
                          allow_patterns=["*.json", "*.txt", "*.safetensors", "*.npz",
                                          "*.tiktoken", "*.model", "*.jinja"])
        (folder(key) / ".complete").write_text(repo)
        if not installed(key):
            raise RuntimeError(f"Incomplete model in {folder(key)}")


if __name__ == "__main__":
    download()
