# dsh-voice

一套给 [dsh](https://github.com/deepseek-ai/dsh) 用的**本地语音插件包**：TTS 播报 + STT 语音输入，外加配套的 GPT-SoVITS 微调脚本和 Qwen3-ASR 字幕脚本。

> # ⚠️ 平台限制（先读这里）
>
> **本项目目前强依赖 Linux**。已在 Fedora + NVIDIA GPU 上验证；代码大量使用
> `bash`、`ffmpeg`、`curl`、`paplay`/`pactl`（PulseAudio/PipeWire）和 vLLM。
> **Windows / macOS 不能直接使用**，需要自行改造播放、进程管理和 shell 部分。
>
> # ⚠️ 非开箱即用
>
> 两个插件**不会自动下载模型，也没有“一键装好”的默认路径**。GPT-SoVITS 目录、
> conda Python 路径、vLLM 路径、ASR 模型目录、端口、音色目录等**全部需要本地配置**。
> 安装有一定上手门槛。**推荐直接把本仓库链接交给 AI 助手**，让它按
> [`docs/AI-INSTALL.md`](docs/AI-INSTALL.md) 和 `AGENTS.md` 执行安装与适配。
>
> 本仓库**不包含**任何预训练权重、微调权重、训练音频或角色音色参考。

## 包含什么

| 组件 | 路径 | 说明 |
|---|---|---|
| TTS 插件 | `packages/dsh-tts-voice-report` | `voice_report` 工具：GPT-SoVITS `api_v2` 合成、响度归一化、本地播放、服务启停/模型热切换、浏览器设置页 |
| STT 插件 | `packages/dsh-voice-chat` | 输入框麦克风胶囊（VAD 常开 / 按住说话）、vLLM Qwen3-ASR 转写、`agent.followup` 注入、半双工闭麦、STT 服务管理 |
| TTS 微调 | `training/tts` | `prepare_data.py`（wav/lab → GPT-SoVITS 训练集）、`run_pipeline.sh`（特征提取 → s1 GPT → s2 SoVITS）、推理/音色测试脚本 |
| STT 字幕 | `inference/stt` | `transcribe.py`：视频/音频 → Qwen3-ASR + ForcedAligner → 中文 SRT；vLLM 启动示例脚本 |
| 体检脚本 | `scripts/doctor.sh` | 只读检查命令、路径、模型、端口和 dsh profile 集成情况 |
| 文档 | `README.md` / `AGENTS.md` / `docs/` | 架构、本地化、AI 安装手册、排障 |

## 架构

```
浏览器                          dsh 宿主进程                        本机服务
───────────────────────────────────────────────────────────────────────────────
输入框麦克风胶囊(VAD/PTT)
   │ base64 WAV
   ▼
/voice/api/voice-submit ──► ffmpeg 16kHz ──► vLLM Qwen3-ASR (默认 127.0.0.1:8081)
   │                                            OpenAI /v1/audio/transcriptions
   ▼
agent.followup("🎤 <转写文本>")                    ▲ 半双工：voice_report 期间自动闭麦
                                                 │
agent 调用 voice_report ──► /tts 内部链路 ──► GPT-SoVITS api_v2 (默认 127.0.0.1:9880)
   │                                            │ /tts、/set_gpt_weights、/set_sovits_weights
   ▼
loudnorm(-16 LUFS) + 1s 前导静音 ──► paplay/ffplay 从本机默认设备播放
```

## 最低要求

- Linux；**强烈建议** NVIDIA GPU（TTS v2ProPlus 约需 3~10GB 显存，ASR 1.7B bf16 另需约 4GB；CPU 只能勉强跑小模型）
- Node.js 与 dsh CLI（插件已在 **dsh 0.1.5-rc.2** 上验证；升级 dsh 后先跑
  `./scripts/doctor.sh`，它包含 profile 集成检查）；`ffmpeg`/`ffprobe`/`curl`；
  `paplay`/`pactl`（PulseAudio 或 PipeWire）
- GPT-SoVITS 官方代码（固定 commit `48b1a016`）+ 其预训练资产
- Qwen3-ASR-1.7B 模型目录 + 可用的 vLLM
- 一个 conda/venv 给 GPT-SoVITS；vLLM 可在任意可执行环境

## 快速开始（完整版请交给 AI）

```bash
git clone https://github.com/aikexue170/dsh-voice.git
cd dsh-voice

# 1) 两个插件各建一份本地配置
cp packages/dsh-tts-voice-report/config.example.json packages/dsh-tts-voice-report/config.json
cp packages/dsh-voice-chat/config.example.json      packages/dsh-voice-chat/config.json
#    编辑 config.json：GPT-SoVITS 目录、Python 路径、模型路径、端口

# 2) 安装插件到 web profile
dsh plugin --profile web add "$PWD/packages/dsh-tts-voice-report"
dsh plugin --profile web add "$PWD/packages/dsh-voice-chat"

# 3) 体检（AI 会按 FAIL/WARN 逐项修复）
./scripts/doctor.sh
```

更详细、可让 AI 逐步执行的安装流程见 [`docs/AI-INSTALL.md`](docs/AI-INSTALL.md)。

## 其他文档

- [`AGENTS.md`](AGENTS.md) — 给 AI 代理的仓库操作规则
- [`docs/AI-INSTALL.md`](docs/AI-INSTALL.md) — 面向 AI 的完整安装剧本
- [`docs/LOCALIZATION.md`](docs/LOCALIZATION.md) — 所有路径/环境变量的本地化对照表
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — 数据流与配置模型
- [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) — 踩坑记录与排障
- [`training/tts/README.md`](training/tts/README.md) — 用自己的声音微调 GPT-SoVITS
- [`inference/stt/README.md`](inference/stt/README.md) — 字幕工具与 vLLM 服务

## License

[MIT](LICENSE)。本仓库只含插件代码、训练/推理脚本和文档；所引用的
GPT-SoVITS（MIT）与 Qwen3-ASR（Apache-2.0）各自保留其上游许可证。
