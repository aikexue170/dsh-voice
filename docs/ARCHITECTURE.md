# 架构说明

## 总体数据流

```
浏览器                                          dsh 宿主进程                                 本机 GPU 服务
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
[设置页]
  语音播报/语音聊天
      │ POST /tts/api/* , /voice/api/*（同源，仅受信 Host/Origin 可访问）
      ▼
[输入框胶囊]  VAD 常开 / PTT 按住说话
      │ base64 WAV（最多 16MiB 请求体）
      ▼
   /voice/api/voice-submit
      │ base64 -d → ffmpeg 16kHz mono s16le
      ▼
   curl multipart POST ─────────────────────────────────────────────► vLLM
      │                                                            Qwen3-ASR-1.7B
      ▼                                                             http://host:port/v1/audio/transcriptions
   agent.followup({role:'user', content:'🎤 <text>'})
      │
      ▼
   agent 看到消息，按需执行任务
      │
      ├─ 调用 voice_report(text, emotion?)
      ▼
   /tts 内部链路（宿主进程）
      │ 1. 按句末标点切句（可选句间静音）
      │ 2. curl POST http://host:port/tts ──────────────────────────► GPT-SoVITS api_v2
      │ 3. loudnorm I=-16 LUFS, TP=-1.5, LRA=11
      │ 4. 1s 前导静音（蓝牙 A2DP 冷启动吞音补偿）
      ▼
   paplay（或 ffplay 兜底）→ 本机默认/指定音频设备
```

## 半双工

`voice-chat` 监听 `session/event`：
- 看到 `tool/call` 且名字是 `voice_report` → `ttsActive=true`；
- 对应 `tool/result` 或 `turn/end` → `ttsActive=false`。

浏览器端每 400ms 拉一次 `/voice/api/voice-state`；`ttsActive` 为真时自动
闭麦（`muted`），避免把播报声转写回对话。

## TTS 插件内部结构

文件：`packages/dsh-tts-voice-report/lib/`

- `config.js`：静态部署配置（repo、Python、端口、模型注册表、默认音色目录）。
- `index.js`（host）：
  - `voice_report` 工具（描述里嵌入当前角色人设，可选 emotion 参考）；
  - `systemPrompt` 播报时机规范（可空）；
  - `/tts/api` HTTP 路由：`getSettings / saveSettings / checkService /
    startService / stopService / switchModel / testVoice / deleteVoice`；
  - 合成与播放：`serial`（全句合成后播）、`parallel`（并行合成、首句即播）、
    `streaming`（每句流式边合成边播）。
- `client.js`（浏览器）：设置页 + 音色/人设/情绪/服务管理表单。

服务管理注意：
- 长驻 GPU daemon 的启动/停止必须用 `danger-full-access`（bwrap 沙箱没有
  `/dev/nvidia*` 且 PID namespace 会遮住宿主进程）；
- 一次性 shell/fs 调用继续使用 `workspace-write`，根为 repo 与音色目录的公共祖先。

## STT 插件内部结构

文件：`packages/dsh-voice-chat/lib/`

- `config.js`：设置文件位置、临时目录、vLLM 默认参数。
- `index.js`（host）：
  - `/voice/api` 路由：`voice-submit / voice-state / voice-config /
    asr-service / asr-health / client-diag / vad-dump / voice-sync`；
  - 诊断工具：`voice_client_diag`、`vad_probe`、`agent_probe`；
  - agent 注入目标解析：session sync → 最后执行工具的 agent → 唯一 root。
- `client.js`（浏览器）：麦克风胶囊（AnalyserNode 的 RMS VAD；阈值
  `max(noiseFloor*3.0, 0.004)` 触发、`max(noiseFloor*2.5, 0.003)` 结束、
  700ms 静音或 30s 上限收尾）、设置页。

## 模型与端口约定

| 组件 | 默认地址 | 关键接口 |
|---|---|---|
| GPT-SoVITS api_v2 | `http://127.0.0.1:9880` | `/docs`、`/tts`、`/set_gpt_weights`、`/set_sovits_weights` |
| vLLM Qwen3-ASR | `http://127.0.0.1:8081` | `/health`、`/v1/audio/transcriptions` |

## 配置与持久化

- 静态部署配置：`packages/*/config.json`（本地、gitignore）。
- TTS 运行设置：默认 `<repo>/tts-notify-settings.json`。
- STT 运行设置：默认 `~/.dsh/voice-chat-settings.json`。
- 服务状态：TTS 在 `<repo>/tmp/api_v2.{pid,log}`；STT 在
  `/tmp/asr-server/vllm.{pid,log}`（均可配置）。
