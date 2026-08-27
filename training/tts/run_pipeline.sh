#!/bin/bash
# GPT-SoVITS v2ProPlus fine-tune pipeline.
#
# Stages: prep (1A text -> 1B hubert+sv -> 1C semantic -> merge) -> s1 GPT -> s2 SoVITS.
# The dataset must already exist as <workspace>/data/{wavs,train.txt}; build it with prepare_data.py.
#
# Everything is configured through environment variables (no machine-specific
# paths are hardcoded):
#   GSV_REPO          GPT-SoVITS checkout root          (required unless ~/gpt-sovits exists)
#   GSV_PYTHON        Python binary for the env         (default: python3)
#   GSV_WORKSPACE     workspace with data/ and outputs  (default: this script's directory)
#   GSV_DATA_DIR      data directory                    (default: $GSV_WORKSPACE/data)
#   GSV_EXP_NAME      experiment name                   (default: my-voice)
#   GSV_DEVICE        CUDA device index                 (default: 0)
#   GSV_S1_EPOCHS     GPT training epochs               (default: 8)
#   GSV_S1_BATCH_SIZE GPT batch size                    (default: 4)
#   GSV_S2_EPOCHS     SoVITS training epochs            (default: 15)
#   GSV_S2_BATCH_SIZE SoVITS batch size                 (default: 4)
#
# Usage:
#   ./run_pipeline.sh all
#   ./run_pipeline.sh prep
#   ./run_pipeline.sh s1
#   ./run_pipeline.sh s2
set -euo pipefail

REPO="${GSV_REPO:-$HOME/gpt-sovits}"
PY="${GSV_PYTHON:-python3}"
WS="${GSV_WORKSPACE:-$(cd "$(dirname "$0")" && pwd)}"
DATA="${GSV_DATA_DIR:-$WS/data}"
EXP="${GSV_EXP_DIR:-$WS/exp}"
OUT="${GSV_OUT_DIR:-$WS/exp_out}"
LOG="${GSV_LOG_DIR:-$WS/logs}"
EXP_NAME="${GSV_EXP_NAME:-my-voice}"
DEVICE="${GSV_DEVICE:-0}"
S1_EPOCHS="${GSV_S1_EPOCHS:-8}"
S1_BATCH="${GSV_S1_BATCH_SIZE:-4}"
S2_EPOCHS="${GSV_S2_EPOCHS:-15}"
S2_BATCH="${GSV_S2_BATCH_SIZE:-4}"
PRE="$REPO/GPT_SoVITS/pretrained_models"

for required in "$REPO/api_v2.py" "$DATA/train.txt"; do
  if [ ! -e "$required" ]; then
    echo "[x] missing: $required" >&2
    echo "    Install GPT-SoVITS at GSV_REPO and run prepare_data.py first." >&2
    exit 1
  fi
done
command -v "$PY" >/dev/null 2>&1 || { echo "[x] python not found: $PY" >&2; exit 1; }

mkdir -p "$EXP" "$OUT" "$LOG"
mkdir -p "$REPO/GPT_weights_v2ProPlus" "$REPO/SoVITS_weights_v2ProPlus"

cd "$REPO"
export PYTHONPATH="$REPO/GPT_SoVITS:$REPO"
export i_part=0
export all_parts=1
export _CUDA_VISIBLE_DEVICES="$DEVICE"
export CUDA_VISIBLE_DEVICES="$DEVICE"
export is_half=True
export exp_name="$EXP_NAME"
export opt_dir="$EXP"
export inp_text="$DATA/train.txt"
export inp_wav_dir="$DATA/wavs"
export hz=25hz

run() { # run <tag> <cmd...>
  local tag=$1; shift
  echo "===== [$(date '+%F %T')] $tag ====="
  "$@" 2>&1 | tee -a "$LOG/$tag.log"
  echo "===== [$(date '+%F %T')] $tag done ====="
}

step_1a() {
  local bert_dir="$PRE/chinese-roberta-wwm-ext-large"
  [ -d "$bert_dir" ] || { echo "[x] missing BERT model: $bert_dir" >&2; exit 1; }
  run 1a-get-text env bert_pretrained_dir="$bert_dir" "$PY" -s GPT_SoVITS/prepare_datasets/1-get-text.py
}

step_1b() {
  local cnh_dir="$PRE/chinese-hubert-base"
  local sv_ckpt="$PRE/sv/pretrained_eres2netv2w24s4ep4.ckpt"
  [ -d "$cnh_dir" ] || { echo "[x] missing cnhubert model: $cnh_dir" >&2; exit 1; }
  [ -f "$sv_ckpt" ] || { echo "[x] missing speaker-verification ckpt: $sv_ckpt" >&2; exit 1; }
  run 1b-hubert env cnhubert_base_dir="$cnh_dir" sv_path="$sv_ckpt" "$PY" -s GPT_SoVITS/prepare_datasets/2-get-hubert-wav32k.py
  run 1b-sv env sv_path="$sv_ckpt" "$PY" -s GPT_SoVITS/prepare_datasets/2-get-sv.py
}

step_1c() {
  local s2g="$PRE/v2Pro/s2Gv2ProPlus.pth"
  local s2cfg="$REPO/GPT_SoVITS/configs/s2v2ProPlus.json"
  [ -f "$s2g" ] || { echo "[x] missing pretrained s2G: $s2g" >&2; exit 1; }
  [ -f "$s2cfg" ] || { echo "[x] missing s2 config: $s2cfg" >&2; exit 1; }
  run 1c-semantic env pretrained_s2G="$s2g" s2config_path="$s2cfg" "$PY" -s GPT_SoVITS/prepare_datasets/3-get-semantic.py
}

step_merge() {
  # The webui merges sharded feature files into the final names; single-GPU
  # runs still produce -0.tsv shards, so merge them explicitly.
  if [ ! -f "$EXP/2-name2text.txt" ]; then
    cat "$EXP/2-name2text-"*.txt > "$EXP/2-name2text.txt"
  fi
  if [ ! -f "$EXP/6-name2semantic.tsv" ]; then
    printf 'item_name\tsemantic_audio\n' > "$EXP/6-name2semantic.tsv"
    cat "$EXP/6-name2semantic-"*.tsv >> "$EXP/6-name2semantic.tsv"
  fi
  run merge-wc wc -l "$EXP/2-name2text.txt" "$EXP/6-name2semantic.tsv"
}

step_s1() {
  local s1_base="$PRE/s1v3.ckpt"
  [ -f "$s1_base" ] || { echo "[x] missing pretrained s1: $s1_base" >&2; exit 1; }
  cat > "$WS/config_s1.yaml" <<YAML
train:
  seed: 1234
  epochs: ${S1_EPOCHS}
  batch_size: ${S1_BATCH}
  save_every_n_epoch: 1
  precision: 16-mixed
  gradient_clip: 1.0
  if_save_latest: true
  if_save_every_weights: true
  if_dpo: false
  exp_name: "${EXP_NAME}"
  half_weights_save_dir: "${REPO}/GPT_weights_v2ProPlus"
optimizer:
  lr: 0.01
  lr_init: 0.00001
  lr_end: 0.0001
  warmup_steps: 2000
  decay_steps: 40000
data:
  max_eval_sample: 8
  max_sec: 54
  num_workers: 4
  pad_val: 1024
model:
  vocab_size: 1025
  phoneme_vocab_size: 732
  embedding_dim: 512
  hidden_dim: 512
  head: 16
  linear_units: 2048
  n_layer: 24
  dropout: 0
  EOS: 1024
  random_bert: 0
pretrained_s1: "${s1_base}"
train_semantic_path: "${EXP}/6-name2semantic.tsv"
train_phoneme_path: "${EXP}/2-name2text.txt"
output_dir: "${OUT}/logs_s1_v2ProPlus"
inference:
  top_k: 15
YAML
  # Re-running s1 with stale lightning checkpoints can trip torch>=2.6
  # weights_only loading. Clear the previous output dir when retraining.
  rm -rf "$OUT/logs_s1_v2ProPlus"
  run s1-gpt "$PY" -s GPT_SoVITS/s1_train.py --config_file "$WS/config_s1.yaml"
}

step_s2() {
  local s2g="$PRE/v2Pro/s2Gv2ProPlus.pth"
  local s2d="$PRE/v2Pro/s2Dv2ProPlus.pth"
  local s2cfg="$REPO/GPT_SoVITS/configs/s2v2ProPlus.json"
  [ -f "$s2g" ] || { echo "[x] missing pretrained s2G: $s2g" >&2; exit 1; }
  [ -f "$s2cfg" ] || { echo "[x] missing s2 config: $s2cfg" >&2; exit 1; }
  mkdir -p "$EXP/logs_s2_v2ProPlus"
  "$PY" - <<PYEOF
import json
cfg = json.load(open("${s2cfg}", encoding="utf-8"))
cfg["train"].update({
    "epochs": ${S2_EPOCHS},
    "batch_size": ${S2_BATCH},
    "gpu_numbers": "${DEVICE}",
    "pretrained_s2G": "${s2g}",
    "pretrained_s2D": "${s2d}",
    "if_save_latest": True,
    "if_save_every_weights": True,
    "save_every_epoch": 1,
    "grad_ckpt": False,
})
cfg["data"]["exp_dir"] = "${EXP}"
cfg["s2_ckpt_dir"] = "${EXP}"
cfg["save_weight_dir"] = "${REPO}/SoVITS_weights_v2ProPlus"
cfg["name"] = "${EXP_NAME}"
cfg["model"]["version"] = "v2ProPlus"
json.dump(cfg, open("${WS}/config_s2.json", "w", encoding="utf-8"), indent=2, ensure_ascii=False)
print("config_s2.json written")
PYEOF
  run s2-sovits "$PY" -s GPT_SoVITS/s2_train.py --config "$WS/config_s2.json"
}

case "${1:-all}" in
  prep) step_1a; step_1b; step_1c; step_merge ;;
  s1)   step_s1 ;;
  s2)   step_s2 ;;
  all)  step_1a; step_1b; step_1c; step_merge; step_s1; step_s2 ;;
  *)    echo "用法: $0 [all|prep|s1|s2]" >&2; exit 1 ;;
esac
echo "PIPELINE_OK"
