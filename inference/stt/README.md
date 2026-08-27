# Qwen3-ASR 推理（STT）

两样东西：

1. `transcribe.py` — 视频/音频 → 中文字幕 SRT（Qwen3-ASR-1.7B +
   Qwen3-ForcedAligner-0.6B 字符级时间戳）。
2. `run_vllm_stt.example.sh` — 单独启动 vLLM 的 Qwen3-ASR 服务，与
   `dsh-voice-chat` 插件设置页里的「启动服务」等价，便于调试。

## 依赖与模型

```bash
pip install -r requirements.txt   # qwen-asr、torch、torchaudio

# 模型下载（二选一）
modelscope download --model Qwen/Qwen3-ASR-1.7B \
  --local_dir ~/models/stt/Qwen3-ASR-1.7B
modelscope download --model Qwen/Qwen3-ForcedAligner-0.6B \
  --local_dir ~/models/stt/Qwen3-ForcedAligner-0.6B
```

默认模型目录 `~/models/stt`；可用环境变量 `QWEN_ASR_MODEL_DIR` /
`DSH_ASR_MODEL_DIR` 或 `--model-dir` 覆盖。

## 生成字幕

```bash
python transcribe.py 视频.mp4 --output-dir ~/subtitles
python transcribe.py a.mp4 b.mkv --max-line-chars 30 --max-line-secs 8
```

主要参数：

| 参数 | 默认 | 说明 |
|---|---|---|
| `--max-line-chars` | 20 | 单条字幕最大字数（自动换行） |
| `--max-line-secs` | 8.0 | 单条字幕最大时长（秒） |
| `--segment-secs` | 240 | 分段转写长度；ForcedAligner 只保证 5 分钟内精确 |
| `--device` | `cuda:0` | 推理设备，CPU 可传 `cpu` |

## 启动 vLLM 服务（供 voice-chat 插件使用）

```bash
DSH_VOICE_STT_MODEL_PATH=~/models/stt/Qwen3-ASR-1.7B \
DSH_VOICE_STT_PORT=8081 \
./run_vllm_stt.example.sh
```

健康检查与转写测试见 [`docs/AI-INSTALL.md`](../docs/AI-INSTALL.md) 第 6.2 节。
