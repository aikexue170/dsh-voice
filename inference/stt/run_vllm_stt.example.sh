#!/bin/bash
# Standalone vLLM server for Qwen3-ASR. This mirrors what the voice-chat
# plugin's settings page does when you click "启动服务"; use it for debugging
# or for running the ASR service outside dsh.
#
# Environment variables (same names as the plugin config):
#   DSH_VOICE_STT_VLLM          vllm executable       (default: vllm)
#   DSH_VOICE_STT_MODEL_PATH    model directory       (default: ~/models/stt/Qwen3-ASR-1.7B)
#   DSH_VOICE_STT_HOST          bind host             (default: 127.0.0.1)
#   DSH_VOICE_STT_PORT          port                  (default: 8081)
#   DSH_VOICE_STT_GPU_MEM       GPU memory fraction   (default: 0.10)
#   DSH_VOICE_STT_MAX_MODEL_LEN max model length      (default: 8192)
#   DSH_VOICE_STT_EXTRA_ARGS    extra vllm arguments  (default: --enforce-eager --trust-remote-code --served-model-name qwen3-asr)
#   DSH_VOICE_STT_STATE_DIR     pid/log directory     (default: /tmp/asr-server)
set -euo pipefail

VLLM="${DSH_VOICE_STT_VLLM:-vllm}"
MODEL_PATH="${DSH_VOICE_STT_MODEL_PATH:-$HOME/models/stt/Qwen3-ASR-1.7B}"
HOST="${DSH_VOICE_STT_HOST:-127.0.0.1}"
PORT="${DSH_VOICE_STT_PORT:-8081}"
GPU_MEM="${DSH_VOICE_STT_GPU_MEM:-0.10}"
MAX_MODEL_LEN="${DSH_VOICE_STT_MAX_MODEL_LEN:-8192}"
EXTRA_ARGS="${DSH_VOICE_STT_EXTRA_ARGS:---enforce-eager --trust-remote-code --served-model-name qwen3-asr}"
STATE_DIR="${DSH_VOICE_STT_STATE_DIR:-/tmp/asr-server}"
PID_FILE="$STATE_DIR/vllm.pid"
LOG_FILE="$STATE_DIR/vllm.log"

if [ ! -d "$MODEL_PATH" ]; then
  echo "[x] model directory not found: $MODEL_PATH" >&2
  exit 1
fi
command -v "$VLLM" >/dev/null 2>&1 || { echo "[x] vllm not found: $VLLM" >&2; exit 1; }

mkdir -p "$STATE_DIR"
nohup "$VLLM" serve "$MODEL_PATH" \
  --host "$HOST" --port "$PORT" \
  --gpu-memory-utilization "$GPU_MEM" \
  --max-model-len "$MAX_MODEL_LEN" \
  $EXTRA_ARGS > "$LOG_FILE" 2>&1 &
echo $! > "$PID_FILE"
echo "started pid $(cat "$PID_FILE"); log: $LOG_FILE"
echo "health: http://$HOST:$PORT/health"
