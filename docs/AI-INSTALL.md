# AI 安装手册（给 AI 助手 / 高级用户）

本手册把安装过程写成**可逐步执行、可逐步验证**的剧本。AI 助手应逐节执行，
每节结束跑对应验证命令；失败就按 `docs/TROUBLESHOOTING.md` 修复，不要跳步。

> 平台声明：**只支持 Linux**。推荐 NVIDIA GPU。插件需要 bash、ffmpeg、curl、
> PulseAudio/PipeWire（`paplay`/`pactl`）、Node.js 与 dsh。
>
> 本仓库不含模型权重和参考音频，所有模型需要在本机另行下载或训练。

---

## 0. 先做环境侦察并写一张“本机适配表”

先运行这些命令，把结果记录成安装变量：

```bash
uname -a
nvidia-smi -L 2>/dev/null || echo 'NO-GPU'
command -v dsh && dsh --version
command -v node; command -v pnpm || true; command -v npm || true
command -v conda || true
command -v ffmpeg ffprobe curl paplay pactl
pactl info 2>/dev/null | sed -n '1,8p'
ls -d ~/miniconda3 ~/anaconda3 2>/dev/null || true
```

> dsh 版本：本插件包已在 **dsh 0.1.5-rc.2** 上验证（`dsh plugin --profile web add`
> 需要 0.1.x 的 dsh CLI）。如果 `dsh --version` 是更旧的构建，先升级 dsh，再继续
> 安装；升级 dsh 后重新运行 `./scripts/doctor.sh` 确认 profile 集成仍通过。

把下面变量填好，后面命令直接引用。所有路径必须为绝对路径：

| 变量 | 含义 | 示例 |
|---|---|---|
| `DSH_ROOT` | 本仓库克隆位置 | `$HOME/dsh-voice` |
| `GSV_REPO` | GPT-SoVITS 代码目录 | `$HOME/gpt-sovits` |
| `GSV_PYTHON` | GPT-SoVITS 环境里的 python | `$HOME/miniconda3/envs/gptsovits/bin/python` |
| `GSV_MODELS` | GPT-SoVITS 预训练资产目录 | `$GSV_REPO/GPT_SoVITS/pretrained_models` |
| `TTS_PORT` | TTS 服务端口 | `9880` |
| `STT_MODEL` | Qwen3-ASR 模型目录 | `$HOME/models/stt/Qwen3-ASR-1.7B` |
| `ALIGNER_MODEL` | ForcedAligner 模型目录 | `$HOME/models/stt/Qwen3-ForcedAligner-0.6B` |
| `VLLM` | vLLM 可执行文件 | `$HOME/miniconda3/bin/vllm` 或 PATH 里的 `vllm` |
| `STT_PORT` | STT 服务端口 | `8081` |
| `VOICES_DIR` | TTS 参考音频目录 | `$GSV_REPO/voices` |

---

## 1. 安装 GPT-SoVITS（TTS 引擎）

```bash
git clone https://github.com/RVC-Boss/GPT-SoVITS.git "$GSV_REPO"
cd "$GSV_REPO"
# 本仓库针对该 commit 调过推理/训练脚本；不建议无脑追最新版
git checkout 48b1a0169a28582a8984402f82cf438d3bfa6aca
```

创建 Python 环境。CUDA 版 PyTorch 的安装命令请以 GPT-SoVITS 上游 README 为准；
下面是最小流程（示例）：

```bash
conda create -n gptsovits python=3.11 -y
conda run -n gptsovits pip install -U pip
conda run -n gptsovits pip install torch torchaudio
conda run -n gptsovits pip install -r requirements.txt
```

下载预训练资产到 `$GSV_REPO/GPT_SoVITS/pretrained_models`（按上游 README 的
“预训练模型”一节执行，常用源为 HuggingFace / ModelScope 的
`lj1995/GPT-SoVITS`）。至少需要：

| 资产 | 用途 |
|---|---|
| `chinese-roberta-wwm-ext-large/` | 文本特征（中文） |
| `chinese-hubert-base/` | 语义/内容特征 |
| `s1v3.ckpt` | v2ProPlus GPT 基座 |
| `v2Pro/s2Gv2ProPlus.pth` | v2ProPlus SoVITS 基座 |
| `v2Pro/s2Dv2ProPlus.pth` | s2 训练判别器（仅训练需要） |
| `sv/pretrained_eres2netv2w24s4ep4.ckpt` | 说话人特征（仅训练需要） |

验证：

```bash
test -f "$GSV_REPO/api_v2.py"
test -f "$GSV_REPO/GPT_SoVITS/pretrained_models/s1v3.ckpt"
test -f "$GSV_REPO/GPT_SoVITS/pretrained_models/v2Pro/s2Gv2ProPlus.pth"
echo OK
```

---

## 2. 安装 Qwen3-ASR（STT 引擎）

下载模型（ModelScope 或 HuggingFace 二选一）：

```bash
mkdir -p "$(dirname "$STT_MODEL")"

# ModelScope（中国大陆通常更快）
pip install -U modelscope
modelscope download --model Qwen/Qwen3-ASR-1.7B --local_dir "$STT_MODEL"
modelscope download --model Qwen/Qwen3-ForcedAligner-0.6B --local_dir "$ALIGNER_MODEL"

# 或 HuggingFace
# pip install -U "huggingface_hub[cli]"
# huggingface-cli download Qwen/Qwen3-ASR-1.7B --local-dir "$STT_MODEL"
# huggingface-cli download Qwen/Qwen3-ForcedAligner-0.6B --local-dir "$ALIGNER_MODEL"
```

安装 vLLM（放在任意可执行环境；插件只要求“可执行文件存在”）：

```bash
conda run -n stt pip install vllm   # 或按 vLLM 官方文档安装 CUDA 版本
command -v vllm || ls "$(dirname "$VLLM")/vllm"
```

验证：

```bash
test -d "$STT_MODEL" && test -f "$STT_MODEL/model.safetensors.index.json"
command -v vllm
echo OK
```

---

## 3. 克隆本仓库并生成本地配置

```bash
git clone https://github.com/aikexue170/dsh-voice.git "$DSH_ROOT"
cd "$DSH_ROOT"
cp packages/dsh-tts-voice-report/config.example.json packages/dsh-tts-voice-report/config.json
cp packages/dsh-voice-chat/config.example.json      packages/dsh-voice-chat/config.json
```

编辑两个 `config.json`（或直接用环境变量覆盖，见 `docs/LOCALIZATION.md`）。
最少要改的字段：

`packages/dsh-tts-voice-report/config.json`：

```json
{
  "repo": "<GSV_REPO>",
  "defaultService": {
    "condaEnv": "<GSV_PYTHON>",
    "workdir": "<GSV_REPO>",
    "port": "<TTS_PORT>"
  },
  "defaultVoicesDir": "<VOICES_DIR>"
}
```

`packages/dsh-voice-chat/config.json`：

```json
{
  "service": {
    "condaEnv": "<VLLM>",
    "modelPath": "<STT_MODEL>",
    "port": "<STT_PORT>"
  }
}
```

> `config.json` 已被 `.gitignore` 忽略，不会误传到 GitHub。

---

## 4. 安装两个插件到 dsh profile

`dsh plugin` 会把剩余参数转发给 profile 目录里的 pnpm，所以传**绝对路径**：

```bash
dsh plugin --profile web add "$DSH_ROOT/packages/dsh-tts-voice-report"
dsh plugin --profile web add "$DSH_ROOT/packages/dsh-voice-chat"
```

如果用户机器上曾装过旧的 `@dsh-external/...` 版本，先移除旧包：

```bash
dsh plugin --profile web remove @dsh-external/dsh-tts-voice-report
dsh plugin --profile web remove @dsh-external/dsh-voice-chat
```

重启 dsh web（用户用 systemd 托管时）：

```bash
systemctl --user restart dsh-web 2>/dev/null || true
```

验证 profile 已经包含两个包：

```bash
dsh --profile web --dump-config 2>/dev/null | grep -E 'dsh-tts-voice-report|dsh-voice-chat'
```

浏览器设置页中应出现「语音播报」与「语音聊天」两个分区。

---

## 5. 跑体检并修复

```bash
cd "$DSH_ROOT"
./scripts/doctor.sh
```

- **FAIL**：路径不存在、命令缺失、profile 未集成、模型文件缺失——必须修复。
- **WARN**：服务未启动、音色目录尚未建、config.json 缺失提示——按需处理。

每修复一项就重跑一次，直到 `FAIL=0`。

---

## 6. 启动服务并做端到端冒烟测试

> 启动服务会占用 GPU 显存。AI 助手应先征得用户同意再启动。

### 6.1 TTS 服务

```bash
mkdir -p "$VOICES_DIR" "$GSV_REPO/tmp"
cd "$GSV_REPO"
nohup "$GSV_PYTHON" api_v2.py -a 127.0.0.1 -p "$TTS_PORT" \
  -c GPT_SoVITS/configs/tts_infer.yaml > "$GSV_REPO/tmp/api_v2.log" 2>&1 &
```

等 30~60 秒，验证：

```bash
curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$TTS_PORT/docs"
# 期望：200
```

合成测试（v2ProPlus 必须带参考音频和其逐字文本）：

```bash
cat > /tmp/tts-req.json <<'REQ'
{"text":"你好，这是语音播报测试。","text_lang":"zh",
 "ref_audio_path":"REPLACE_WITH_REF_WAV",
 "prompt_text":"REPLACE_WITH_REF_TRANSCRIPT","prompt_lang":"zh",
 "media_type":"wav","speed_factor":1.0}
REQ
sed -i "s#REPLACE_WITH_REF_WAV#$VOICES_DIR/my-voice.wav#" /tmp/tts-req.json
sed -i "s#REPLACE_WITH_REF_TRANSCRIPT#参考音频逐字文本#" /tmp/tts-req.json
curl -s -X POST "http://127.0.0.1:$TTS_PORT/tts" \
  -H 'Content-Type: application/json' --data-binary @/tmp/tts-req.json -o /tmp/tts-test.wav
file /tmp/tts-test.wav   # 期望：RIFF ... WAVE audio
```

> 没有参考音频时，可以自己录一句 3~10 秒干净人声放在 `$VOICES_DIR/`，
> 同名 `.txt` 写逐字文本。

### 6.2 STT 服务

```bash
mkdir -p /tmp/asr-server
nohup "$VLLM" serve "$STT_MODEL" --host 127.0.0.1 --port "$STT_PORT" \
  --gpu-memory-utilization 0.10 --max-model-len 8192 \
  --enforce-eager --trust-remote-code --served-model-name qwen3-asr \
  > /tmp/asr-server/vllm.log 2>&1 &
```

等 10~30 秒，验证：

```bash
curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$STT_PORT/health"
# 期望：200
```

转写测试（用任意 1~3 秒 WAV；正弦音可能识别为空文本，HTTP 200 即链路正常）：

```bash
ffmpeg -v error -y -f lavfi -i "sine=frequency=440:duration=1" \
  -ar 16000 -ac 1 /tmp/asr-test.wav
curl -s -F "file=@/tmp/asr-test.wav" -F "model=qwen3-asr" \
  "http://127.0.0.1:$STT_PORT/v1/audio/transcriptions"
# 期望：返回 JSON，text 字段存在（可为空串）
```

### 6.3 端到端

在 dsh web 设置页：
1. 「语音播报」→ 启动服务 → 检查状态 → 试听；
2. 「语音聊天」→ 选择 常开识别 或 按住说话 → 启动服务 → 检查状态；
3. 对着麦克风说话，文字应注入对话；让 agent 完成一个小任务，应听到播报。

---

## 7. 验收清单

- [ ] `./scripts/doctor.sh` 无 FAIL
- [ ] `curl ...:$TTS_PORT/docs` 返回 200
- [ ] `curl ...:$TTS_PORT/tts` 产出有效 WAV
- [ ] `curl ...:$STT_PORT/health` 返回 200
- [ ] `/v1/audio/transcriptions` 返回 JSON
- [ ] `dsh --profile web --dump-config` 包含两个插件包名
- [ ] 设置页两个分区可见
- [ ] 麦克风输入可注入；`voice_report` 可从本机扬声器播报
