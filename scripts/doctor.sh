#!/bin/bash
# dsh-voice installation doctor.
#
# Read-only checks for both voice plugins and their local model services.
# Run after every installation/adaptation step; fix FAIL items, decide about
# WARN items (e.g. a service may be intentionally stopped).
#
# Usage:
#   ./scripts/doctor.sh
#   DSH_PROFILE=web ./scripts/doctor.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROFILE="${DSH_PROFILE:-web}"
PASS=0; FAIL=0; WARN=0
TMP_CONFIG="$(mktemp)"
trap 'rm -f "$TMP_CONFIG"' EXIT

section() { printf '\n== %s ==\n' "$*"; }
ok()   { PASS=$((PASS+1)); printf '  [OK]   %s\n' "$*"; }
bad()  { FAIL=$((FAIL+1)); printf '  [FAIL] %s\n' "$*"; }
warn() { WARN=$((WARN+1)); printf '  [WARN] %s\n' "$*"; }

has_cmd() { command -v "$1" >/dev/null 2>&1; }
probe_http() { # $1=url
  local code
  code="$(curl -sS -m 5 -o /dev/null -w '%{http_code}' "$1" 2>/dev/null || echo 000)"
  [ "$code" != "000" ] && [ "$code" != "404" ]
}

# Resolve the effective plugin config exactly like the plugins do.
if command -v node >/dev/null 2>&1; then
  node "$ROOT/scripts/doctor.mjs" > "$TMP_CONFIG" 2>/dev/null || true
fi
node_val() { # $1=<tts|stt> $2=<path expression>
  node -e "const fs=require('fs');let c={};try{c=JSON.parse(fs.readFileSync(process.argv[1],'utf8'))}catch(e){};const v=(s,p)=>p.split('.').reduce((o,k)=>(o&&o[k]!==undefined)?o[k]:null,s);let r=v(c[process.argv[2]],process.argv[3]);process.stdout.write(r===null?'':String(r))" "$TMP_CONFIG" "$1" "$2" 2>/dev/null
}

section "1. Core commands"
for c in git node ffmpeg ffprobe curl paplay pactl; do
  if has_cmd "$c"; then ok "command: $c"; else bad "missing command: $c"; fi
done

section "2. Runtime platforms"
if has_cmd nvidia-smi && nvidia-smi -L >/dev/null 2>&1; then
  ok "nvidia-smi sees a GPU"
else
  warn "nvidia-smi unavailable or no GPU visible (TTS/ASR will be very slow on CPU)"
fi
if has_cmd dsh; then
  ok "dsh CLI found"
else
  bad "dsh CLI not found (install the dsh harness first)"
fi
uname_s="$(uname -s 2>/dev/null || true)"
case "$uname_s" in
  Linux) ok "OS is Linux (supported platform)" ;;
  *) bad "unsupported platform: ${uname_s:-unknown}; this project currently requires Linux" ;;
esac

section "3. Plugin packages and local config"
for pkg in dsh-tts-voice-report dsh-voice-chat; do
  [ -f "$ROOT/packages/$pkg/package.json" ] && ok "package present: $pkg" || bad "missing package: $pkg"
  if [ -f "$ROOT/packages/$pkg/config.json" ]; then
    ok "local config.json present: $pkg"
  else
    warn "$pkg: config.json missing; copy config.example.json and edit it"
  fi
done
if grep -RIn --exclude=config.json "/home/alkaid" "$ROOT/packages" >/dev/null 2>&1; then
  bad "stale /home/alkaid paths found in package source (config.json is local and excluded; run: grep -RIn --exclude=config.json /home/alkaid packages)"
else
  ok "no stale /home/alkaid paths in package source"
fi

section "4. TTS (GPT-SoVITS)"
TTS_REPO="$(node_val tts repo)"
TTS_PY="$(node_val tts service.condaEnv)"
TTS_HOST="$(node_val tts service.host)"
TTS_PORT="$(node_val tts service.port)"
TTS_WORKDIR="$(node_val tts service.workdir)"
TTS_VOICES="$(node_val tts voicesDir)"
TTS_MODEL="$(node_val tts defaultModel)"
[ -n "$TTS_REPO" ] || { TTS_REPO="$HOME/gpt-sovits"; warn "could not resolve TTS repo from config; falling back to $TTS_REPO"; }
[ -n "$TTS_PY" ] || TTS_PY=python3
[ -n "$TTS_HOST" ] || TTS_HOST=127.0.0.1
[ -n "$TTS_PORT" ] || TTS_PORT=9880
[ -n "$TTS_WORKDIR" ] || TTS_WORKDIR="$TTS_REPO"
printf '  resolved: repo=%s\n  resolved: service=%s:%s python=%s\n' "$TTS_REPO" "$TTS_HOST" "$TTS_PORT" "$TTS_PY"
[ -d "$TTS_REPO" ] && ok "GPT-SoVITS repo: $TTS_REPO" || bad "GPT-SoVITS repo not found: $TTS_REPO"
[ -f "$TTS_REPO/api_v2.py" ] && ok "api_v2.py present" || bad "api_v2.py missing in repo (wrong GSV_REPO?)"
if [ -d "$TTS_VOICES" ]; then ok "voices dir present: $TTS_VOICES"; else warn "voices dir missing (will be created?): $TTS_VOICES"; fi

MODELS_JSON="$(node -e "const fs=require('fs');let c={};try{c=JSON.parse(fs.readFileSync(process.argv[1],'utf8'))}catch(e){};process.stdout.write(JSON.stringify((c.tts&&c.tts.models)||{}))" "$TMP_CONFIG" 2>/dev/null)"
if [ -n "$MODELS_JSON" ]; then
  MODELS_JSON="$MODELS_JSON" node - <<'NODE'
const fs = require('fs')
const models = JSON.parse(process.env.MODELS_JSON || '{}')
for (const [id, m] of Object.entries(models)) {
  console.log('  model:', id, '-', m.label || '(no label)')
}
NODE
  MODEL_ID="$(node_val tts defaultModel)"
  MODEL_CFG="$(node -e "const fs=require('fs');let c={};try{c=JSON.parse(fs.readFileSync(process.argv[1],'utf8'))}catch(e){};const m=(c.tts&&c.tts.models||{})[process.argv[2]];process.stdout.write(m&&m.config?m.config:'')" "$TMP_CONFIG" "$MODEL_ID" 2>/dev/null)"
  MODEL_GPT="$(node -e "const fs=require('fs');let c={};try{c=JSON.parse(fs.readFileSync(process.argv[1],'utf8'))}catch(e){};const m=(c.tts&&c.tts.models||{})[process.argv[2]];process.stdout.write(m&&m.gpt?m.gpt:'')" "$TMP_CONFIG" "$MODEL_ID" 2>/dev/null)"
  MODEL_SOVITS="$(node -e "const fs=require('fs');let c={};try{c=JSON.parse(fs.readFileSync(process.argv[1],'utf8'))}catch(e){};const m=(c.tts&&c.tts.models||{})[process.argv[2]];process.stdout.write(m&&m.sovits?m.sovits:'')" "$TMP_CONFIG" "$MODEL_ID" 2>/dev/null)"
  case "$MODEL_CFG" in
    /*) [ -f "$MODEL_CFG" ] && ok "active model config: $MODEL_CFG" || bad "active model config missing: $MODEL_CFG" ;;
    *)  [ -f "$TTS_REPO/$MODEL_CFG" ] && ok "active model config: $TTS_REPO/$MODEL_CFG" || bad "active model config missing: $TTS_REPO/$MODEL_CFG" ;;
  esac
  for pair in "gpt:$MODEL_GPT" "sovits:$MODEL_SOVITS"; do
    kind="${pair%%:*}"; path="${pair#*:}"
    [ -n "$path" ] || { warn "active model $kind weight path empty"; continue; }
    case "$path" in
      /*) [ -f "$path" ] && ok "$kind weights: $path" || bad "$kind weights missing: $path" ;;
      *)  [ -f "$TTS_REPO/$path" ] && ok "$kind weights: $TTS_REPO/$path" || bad "$kind weights missing: $TTS_REPO/$path" ;;
    esac
  done
else
  warn "could not read TTS model registry from config"
fi
if curl -sS -m 5 -o /dev/null "http://$TTS_HOST:$TTS_PORT/docs" >/dev/null 2>&1; then
  ok "TTS api_v2 responds at http://$TTS_HOST:$TTS_PORT/docs"
else
  warn "TTS api_v2 not responding at http://$TTS_HOST:$TTS_PORT/docs (service may be stopped)"
fi

section "5. STT (Qwen3-ASR via vLLM)"
STT_VLLM="$(node_val stt service.condaEnv)"
STT_MODEL="$(node_val stt service.modelPath)"
STT_HOST="$(node_val stt service.host)"
STT_PORT="$(node_val stt service.port)"
[ -n "$STT_VLLM" ] || STT_VLLM=vllm
[ -n "$STT_HOST" ] || STT_HOST=127.0.0.1
[ -n "$STT_PORT" ] || STT_PORT=8081
printf '  resolved: vllm=%s model=%s\n  resolved: service=%s:%s\n' "$STT_VLLM" "$STT_MODEL" "$STT_HOST" "$STT_PORT"
if has_cmd "$STT_VLLM"; then ok "vllm executable: $STT_VLLM"; else
  case "$STT_VLLM" in
    */*) bad "vllm executable not found: $STT_VLLM" ;;
    *)   warn "vllm not found on PATH: $STT_VLLM" ;;
  esac
fi
[ -d "$STT_MODEL" ] && ok "ASR model dir: $STT_MODEL" || bad "ASR model dir not found: $STT_MODEL"
if curl -sS -m 5 -o /dev/null "http://$STT_HOST:$STT_PORT/health" >/dev/null 2>&1; then
  ok "STT vLLM responds at http://$STT_HOST:$STT_PORT/health"
else
  warn "STT vLLM not responding at http://$STT_HOST:$STT_PORT/health (service may be stopped)"
fi

section "6. dsh profile integration"
if has_cmd dsh; then
  DUMP="$(dsh --profile "$PROFILE" --dump-config 2>/dev/null || true)"
  if printf '%s' "$DUMP" | grep -q "aikexue170/dsh-tts-voice-report"; then
    ok "profile $PROFILE contains dsh-tts-voice-report"
  else
    warn "profile $PROFILE does not contain @aikexue170/dsh-tts-voice-report (install with: dsh plugin --profile $PROFILE add <path>)"
  fi
  if printf '%s' "$DUMP" | grep -q "aikexue170/dsh-voice-chat"; then
    ok "profile $PROFILE contains dsh-voice-chat"
  else
    warn "profile $PROFILE does not contain @aikexue170/dsh-voice-chat (install with: dsh plugin --profile $PROFILE add <path>)"
  fi
fi

printf '\n== Summary ==\n'
printf '  PASS=%d FAIL=%d WARN=%d\n' "$PASS" "$FAIL" "$WARN"
[ "$FAIL" -eq 0 ] || exit 1
exit 0
