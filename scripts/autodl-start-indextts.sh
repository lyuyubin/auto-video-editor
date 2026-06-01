#!/usr/bin/env bash
set -euo pipefail

cd /root/autodl-tmp/index-tts
source .venv/bin/activate

export HF_ENDPOINT="${HF_ENDPOINT:-https://hf-mirror.com}"
export HF_HOME="${HF_HOME:-/root/autodl-tmp/index-tts/.huggingface}"
export HF_HUB_CACHE="${HF_HUB_CACHE:-/root/autodl-tmp/index-tts/.huggingface/hub}"
export HF_HUB_DISABLE_XET="${HF_HUB_DISABLE_XET:-1}"
unset TRANSFORMERS_CACHE

python webui.py --host 127.0.0.1 --port 7860
