# 排障手册

以下问题来自真实部署经历。AI 助手安装失败时，按症状查表。

## 1. `voice_report` 报“TTS 服务未响应”

- 确认 api_v2 是否启动：`curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:9880/docs`
- 确认端口与 `config.json` 一致；启动命令：
  ```bash
  cd <GSV_REPO>
  nohup <GSV_PYTHON> api_v2.py -a 127.0.0.1 -p 9880 \
    -c GPT_SoVITS/configs/tts_infer.yaml > <GSV_REPO>/tmp/api_v2.log 2>&1 &
  ```
- 看日志 `<GSV_REPO>/tmp/api_v2.log`；刚启动要等 30~60 秒加载模型。

## 2. 播报声音非常小 / 听不见

- GPT-SoVITS 原始输出平均约 -42dB，直接播放几乎无声。插件已在合成链内置
  `loudnorm=I=-16:TP=-1.5:LRA=11`；如果绕过插件直接听 api_v2 输出，请自行响度归一化。
- 检查 `pactl info` 与 `wpctl status`，确认系统默认 sink 不是静音/HDMI 空输出。

## 3. 蓝牙耳机每次播报开头吞字

- A2DP sink 空闲挂起后，重建流的前几百毫秒音频被丢弃。插件默认给每段播报
  前置 1 秒静音（`LEAD_IN_MS=1000`，位于 TTS `lib/index.js` 顶部）。
- 如果仍然吞字，把 `LEAD_IN_MS` 调大（改动后需重启 dsh web）。

## 4. 插件设置页能启动/停止服务，但操作无效

- 长驻 GPU 服务不能用 bwrap 沙箱：
  - bwrap 的 `/dev` 没有 `/dev/nvidia*`，CUDA 初始化失败；
  - `--unshare-pid` 让 kill 看不见宿主进程，导致“已停止”但显存没释放。
- 两个插件的 start/stop 已经使用 `danger-full-access`，这是有意为之；
  一次性合成/播放仍保持沙箱。
- 如果自行魔改时把服务管理改回 `workspace-write`，上述症状会复现。

## 5. TTS 服务启动即崩 / CUDA 报错

- 确认 `<GSV_PYTHON>` 是安装了 GPT-SoVITS `requirements.txt` 和 CUDA 版
  PyTorch 的环境，而不是系统 `python3`。
- 确认 `nvidia-smi` 可见 GPU，且显存足够（v2ProPlus 推理约 3~10GB，
  训练 s2 在 24GB 卡上建议 `batch_size=4`）。
- 不要追最新 GPT-SoVITS commit；本仓库以 `48b1a016` 为准。

## 6. 预处理脚本 import 失败

独立跑 GPT-SoVITS 预处理脚本时，webui 的隐式 sys.path 行为不存在，必须显式设置：

```bash
export PYTHONPATH="$GSV_REPO/GPT_SoVITS:$GSV_REPO"
cd "$GSV_REPO"
python -s GPT_SoVITS/prepare_datasets/1-get-text.py
```

`training/tts/run_pipeline.sh` 已经设置，不需要手动再设。

## 7. 特征合并后 s1 找不到 `6-name2semantic.tsv`

- 单卡运行也会产出 `6-name2semantic-0.tsv` 分片名。需要合并成带表头的
  `6-name2semantic.tsv`，以及合并 `2-name2text-*.txt`。
- `run_pipeline.sh prep` 已包含 `step_merge`。

## 8. s1 重跑报 torch `weights_only` 兼容错误

- 旧 lightning checkpoint 在 torch>=2.6 下可能触发。重跑 s1 前清空
  `exp_out/logs_s1_v2ProPlus`（`run_pipeline.sh` 已自动清理）。

## 9. s2 训练报 s2D 预训练判别器不存在

- `v2Pro/s2Dv2ProPlus.pth` 缺失时，GPT-SoVITS 会跳过判别器预训练、从头训练，
  属预期行为，不阻塞训练；若下载完整预训练资产则不会出现该提示。

## 10. TTS 推理报错或音色不对

- v2ProPlus 推理**必须**提供 `ref_audio_path` + `prompt_text`；参考音频
  3~10 秒、干净、单说话人，`.txt` 是逐字文本。
- 微调模型定的是“咬字质感/韵律自然度”，**音色主要由参考音频决定**；想验证
  这一点用 `training/tts/timbre_test.py`。
- `init_t2s_weights()/init_vits_weights()` 会把权重路径写回 yaml 的
  `custom` 段。测试脚本用完注意还原，或重启 api_v2 前让插件自动重写配置。

## 11. STT `/health` 200，但转写无文本

- 正弦波/纯噪声/静音本来就没有可识别内容，`text` 为空是正常的。
- 确认 multipart 字段名为 `file`，`model=qwen3-asr` 与启动参数
  `--served-model-name qwen3-asr` 一致。
- 确认录音采样率/位深：插件会在宿主端用 ffmpeg 重采样到 16kHz mono s16le。

## 12. 改了 STT host/port 后转写仍走旧端口

- 旧版本曾把 `ASR_URL` 写死为 `127.0.0.1:8081`。本仓库已修复为跟随当前
  `config.service.host/port`。若仍复现，检查是否加载了旧插件包。

## 13. 浏览器麦克风报 getUserMedia 不可用

- getUserMedia 需要安全上下文：用 `http://127.0.0.1` 访问；远程域名必须 HTTPS。
- 确认浏览器没有全局禁用麦克风权限。

## 14. 多会话时语音没有注入当前对话

- 使用设置页或让 agent 调用一次 `agent_probe` 诊断工具，校准注入目标；
- 单会话应自动解析唯一 root；多会话时以最近执行工具的 agent 为准。

## 15. 安装后 dsh 设置页看不到两个分区

- 确认 `dsh plugin --profile web add <绝对路径>` 成功；
- 确认 `dsh --profile web --dump-config` 出现两个包名；
- 重启 dsh web（systemd 用户服务：`systemctl --user restart dsh-web`）；
- 浏览器强刷一次（client bundle 可能被缓存）。
