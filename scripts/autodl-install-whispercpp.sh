#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/root/autodl-tmp/auto-video-editor-fixed-final}"
BASE_DIR="${WHISPER_CPP_HOME:-/root/autodl-tmp/whispercpp}"
REPO_DIR="$BASE_DIR/whisper.cpp"
MODEL_NAME="${WHISPER_CPP_MODEL_NAME:-small}"
LANGUAGE="${WHISPER_LANGUAGE:-zh}"

mkdir -p "$BASE_DIR"

echo "===== whisper.cpp install ====="
if [ ! -d "$REPO_DIR/.git" ]; then
  git clone https://github.com/ggml-org/whisper.cpp "$REPO_DIR"
else
  git -C "$REPO_DIR" pull --ff-only || true
fi

cd "$REPO_DIR"

if command -v cmake >/dev/null 2>&1; then
  cmake -B build -DWHISPER_CUDA=ON || cmake -B build
  cmake --build build -j"$(nproc)"
else
  make -j"$(nproc)"
fi

if [ ! -f "models/ggml-${MODEL_NAME}.bin" ]; then
  bash models/download-ggml-model.sh "$MODEL_NAME"
fi

BIN_PATH=""
for candidate in \
  "$REPO_DIR/build/bin/whisper-cli" \
  "$REPO_DIR/build/bin/main" \
  "$REPO_DIR/main"; do
  if [ -x "$candidate" ]; then
    BIN_PATH="$candidate"
    break
  fi
done

if [ -z "$BIN_PATH" ]; then
  echo "没有找到 whisper.cpp 可执行文件，请检查构建输出" >&2
  exit 1
fi

MODEL_PATH="$REPO_DIR/models/ggml-${MODEL_NAME}.bin"
if [ ! -f "$MODEL_PATH" ]; then
  echo "没有找到模型文件：$MODEL_PATH" >&2
  exit 1
fi

cd "$APP_DIR"
if [ -f .env ]; then
  BACKUP_FILE="$APP_DIR/.env.whispercpp-bak-$(date +%Y%m%d-%H%M%S)"
  cp .env "$BACKUP_FILE"
  echo "Backed up .env to $BACKUP_FILE"
fi

python3 - "$APP_DIR/.env" "$BIN_PATH" "$MODEL_PATH" "$LANGUAGE" <<'PY'
from pathlib import Path
import sys

env_path = Path(sys.argv[1])
bin_path = sys.argv[2]
model_path = sys.argv[3]
language = sys.argv[4]

updates = {
    "ALIGNMENT_BACKEND": "whisper-cpp",
    "WHISPER_CPP_BIN": bin_path,
    "WHISPER_MODEL_PATH": model_path,
    "WHISPER_LANGUAGE": language,
}

lines = env_path.read_text().splitlines() if env_path.exists() else []
seen = set()
next_lines = []
for line in lines:
    key = line.split("=", 1)[0].strip() if "=" in line else ""
    if key in updates:
        next_lines.append(f"{key}={updates[key]}")
        seen.add(key)
    else:
        next_lines.append(line)
if next_lines and next_lines[-1].strip():
    next_lines.append("")
next_lines.append("# Audio recognition subtitle calibration")
for key, value in updates.items():
    if key not in seen:
        next_lines.append(f"{key}={value}")
env_path.write_text("\n".join(next_lines) + "\n")
PY

echo "whisper.cpp installed."
echo "Restart the website service, then run:"
echo "bash /root/autodl-tmp/auto-video-editor-fixed-final/scripts/autodl-check.sh"
