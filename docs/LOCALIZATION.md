# 本地化适配对照表

**所有路径都是机器相关的，必须逐台配置。** 插件启动时按以下优先级取值：

```
环境变量 > 包目录下的 config.json > 内置默认值
```

`config.json` 是本地文件、被 `.gitignore` 忽略；仓库只提供 `config.example.json`。

## TTS 插件：`packages/dsh-tts-voice-report`

| 配置键 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `repo` | `DSH_VOICE_TTS_REPO` | `~/gpt-sovits` | GPT-SoVITS 仓库根目录；模型/权重/音色相对路径都以它为基准 |
| `defaultService.condaEnv` | `DSH_VOICE_TTS_PYTHON` | `python3` | 启动 `api_v2.py` 用的 Python（conda env 的绝对路径） |
| `defaultService.host` | `DSH_VOICE_TTS_HOST` | `127.0.0.1` | TTS 服务监听地址 |
| `defaultService.port` | `DSH_VOICE_TTS_PORT` | `9880` | TTS 服务端口 |
| `defaultService.launchArgs` | `DSH_VOICE_TTS_LAUNCH_ARGS` | 见 example | 启动参数；`-a/-p/-c` 会被当前设置自动替换 |
| `defaultService.workdir` | `DSH_VOICE_TTS_WORKDIR` | `repo` | 服务进程的工作目录 |
| `defaultVoicesDir` | `DSH_VOICE_TTS_VOICES_DIR` | `<repo>/voices` | 参考音色目录 |
| `settingsFile` | `DSH_VOICE_TTS_SETTINGS_FILE` | `<repo>/tts-notify-settings.json` | 插件运行设置（音色、人设、播放方式） |
| `tmpDir` | — | `<repo>/tmp` | 合成临时文件、pid、日志 |
| `defaultModel` | `DSH_VOICE_TTS_DEFAULT_MODEL` | 第一个模型 | 启动时加载的模型 id |
| `models` | 仅 config.json | `base` | 模型注册表，见下 |
| `emotions` / `defaultEmotionRefs` | 仅 config.json | 三档情绪、空映射 | 情绪参考映射，用户在设置页可再改 |

### `models` 条目

```json
"my-voice": {
  "label": "我的微调音色",
  "config": "GPT_SoVITS/configs/tts_infer.yaml",
  "gpt": "GPT_weights_v2ProPlus/my-voice-e8.ckpt",
  "sovits": "SoVITS_weights_v2ProPlus/my-voice_e15_s1980.pth",
  "version": "v2ProPlus"
}
```

`config/gpt/sovits` 相对路径基于 `repo`；也可以是绝对路径。启动服务时插件会把
`config` 里 `custom` 段的两个权重路径和 `version` 写为当前模型，再启动
`api_v2`。运行中切换模型走 `/set_gpt_weights` + `/set_sovits_weights` 热替换。

## STT 插件：`packages/dsh-voice-chat`

| 配置键 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `service.condaEnv` | `DSH_VOICE_STT_VLLM` | `vllm` | vLLM 可执行文件（PATH 名或绝对路径） |
| `service.modelPath` | `DSH_VOICE_STT_MODEL_PATH` | `~/models/stt/Qwen3-ASR-1.7B` | Qwen3-ASR 模型目录 |
| `service.host` | `DSH_VOICE_STT_HOST` | `127.0.0.1` | vLLM 监听地址 |
| `service.port` | `DSH_VOICE_STT_PORT` | `8081` | vLLM 端口；转写请求跟随此值 |
| `service.gpuMem` | `DSH_VOICE_STT_GPU_MEM` | `0.10` | vLLM GPU 显存占比 |
| `service.maxModelLen` | `DSH_VOICE_STT_MAX_MODEL_LEN` | `8192` | vLLM max-model-len |
| `service.extraArgs` | `DSH_VOICE_STT_EXTRA_ARGS` | `--enforce-eager --trust-remote-code --served-model-name qwen3-asr` | 额外启动参数 |
| `asrPath` | — | `/v1/audio/transcriptions` | OpenAI 兼容转写端点路径 |
| `asrModel` | `DSH_VOICE_STT_ASR_MODEL` | `qwen3-asr` | multipart 表单中的 model 字段 |
| `settingsFile` | `DSH_VOICE_STT_SETTINGS_FILE` | `~/.dsh/voice-chat-settings.json` | 模式与服务配置持久化文件 |
| `stateDir` | `DSH_VOICE_STT_STATE_DIR` | `/tmp/asr-server` | vLLM pid/log 目录 |
| `tmpDir` | `DSH_VOICE_STT_TMP_DIR` | `/tmp/voice-chat` | 上传音频与转写临时文件 |

## 训练/推理脚本的环境变量

| 脚本 | 环境变量 |
|---|---|
| `training/tts/prepare_data.py` | `TTS_DATA_SRC`、`TTS_DATA_OUT`、`TTS_SPEAKER`、`TTS_LANG`；或命令行 `--src` 等 |
| `training/tts/run_pipeline.sh` | `GSV_REPO`、`GSV_PYTHON`、`GSV_WORKSPACE`、`GSV_DATA_DIR`、`GSV_EXP_NAME`、`GSV_DEVICE`、`GSV_S1_EPOCHS`、`GSV_S1_BATCH_SIZE`、`GSV_S2_EPOCHS`、`GSV_S2_BATCH_SIZE` |
| `training/tts/test_trained.py` | `GSV_REPO`、`TTS_CONFIG`、`TTS_GPT_WEIGHTS`、`TTS_SOVITS_WEIGHTS`、`TTS_REF_AUDIO`、`TTS_PROMPT_TEXT` |
| `inference/stt/transcribe.py` | `QWEN_ASR_MODEL_DIR` / `DSH_ASR_MODEL_DIR`；或 `--model-dir` |
| `inference/stt/run_vllm_stt.example.sh` | `DSH_VOICE_STT_*`（与 STT 插件一致） |

## 本仓库会检查的“泄漏”

`scripts/doctor.sh` 会拒绝提交里出现任何真实用户路径（当前检查
`/home/alkaid`）。新增脚本时请保持同一习惯。
