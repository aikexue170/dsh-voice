# GPT-SoVITS v2ProPlus 微调（TTS）

把 3~30 秒单说话人音频 + 逐字文本炼成一个专属音色模型，再注册进
`dsh-tts-voice-report` 插件。

> 版权提醒：请只使用你有权训练和发布的声音数据。本仓库不提供、也不分发
> 任何训练数据或微调权重。

## 文件

| 文件 | 作用 |
|---|---|
| `prepare_data.py` | 原始 `<name>.wav` + `<name>.lab` → `data/wavs` + `data/train.txt` |
| `run_pipeline.sh` | 特征提取 1A→1B→1C→合并 → s1 GPT → s2 SoVITS |
| `config_s1.template.yaml` | s1 训练配置模板（run_pipeline 会自动生成实际文件） |
| `config_s2.template.json` | s2 训练配置模板（同上） |
| `test_trained.py` | 独立进程推理测试（不碰 9880 服务） |
| `timbre_test.py` | 音色跟随实验：训练模型 + 他人参考音频 |

## 数据格式

`prepare_data.py` 输出 GPT-SoVITS 训练集：

```
data/
  wavs/<name>.wav
  train.txt
```

`train.txt` 每行：

```
<name>.wav|<speaker>|ZH|<台词>
```

原始 `.lab` 与 `.wav` 同名同目录。支持游戏标注包常见的占位符：
`{F#女声}{M#男声}`、`{RUBY_B#内容}{RUBY_E#}`、`{NICKNAME}` 等。

## 快速开始

```bash
# 0. 先装好 GPT-SoVITS（见 docs/AI-INSTALL.md 第 1 节）
# 1. 洗数据
python prepare_data.py --src /path/to/raw --out-dir data --speaker my-voice --lang ZH

# 2. 一条龙训练（特征约 2 分钟 + s1 数分钟 + s2 约 12 分钟，视 GPU 而定）
GSV_REPO=~/gpt-sovits \
GSV_PYTHON=~/miniconda3/envs/gptsovits/bin/python \
GSV_WORKSPACE="$(pwd)" \
GSV_EXP_NAME=my-voice \
./run_pipeline.sh all
```

也可以分步：

```bash
./run_pipeline.sh prep   # 特征
./run_pipeline.sh s1     # GPT 语义模型
./run_pipeline.sh s2     # SoVITS 音色解码器
```

产出：

- `$GSV_REPO/GPT_weights_v2ProPlus/<exp_name>-e<epoch>.ckpt`
- `$GSV_REPO/SoVITS_weights_v2ProPlus/<exp_name>_e<epoch>_s<step>.pth`

## 训练后测试

```bash
GSV_REPO=~/gpt-sovits python test_trained.py \
  --gpt-weights ~/gpt-sovits/GPT_weights_v2ProPlus/my-voice-e8.ckpt \
  --sovits-weights ~/gpt-sovits/SoVITS_weights_v2ProPlus/my-voice_e15_s1980.pth \
  --ref-audio ~/gpt-sovits/voices/my-voice.wav \
  --prompt-text "参考音频的逐字文本" \
  "这是一段训练后推理测试。"
```

想确认微调模型贡献多少、音色是否主要跟参考音频走：

```bash
GSV_REPO=~/gpt-sovits python timbre_test.py \
  --gpt-weights .../my-voice-e8.ckpt \
  --sovits-weights .../my-voice_e15_s1980.pth \
  --ref-audio /path/to/other-voice.wav \
  --prompt-text "另一段参考音频的逐字文本" \
  --text "测试合成文本"
```

## 注册进 TTS 插件

编辑 `packages/dsh-tts-voice-report/config.json` 的 `models`，加入：

```json
"my-voice": {
  "label": "我的微调音色",
  "config": "GPT_SoVITS/configs/tts_infer.yaml",
  "gpt": "GPT_weights_v2ProPlus/my-voice-e8.ckpt",
  "sovits": "SoVITS_weights_v2ProPlus/my-voice_e15_s1980.pth",
  "version": "v2ProPlus"
}
```

重启 dsh web 后，设置页「语音播报」会出现该模型按钮。

## 显存与参数

- s2 训练比推理吃显存；24GB 卡建议 `batch_size=4`，不要无脑用大 batch。
- 机器上若同时常驻 LLM / TTS / STT 服务，先把显存预算留够，再开始训练。
- `GSV_S1_EPOCHS`、`GSV_S1_BATCH_SIZE`、`GSV_S2_EPOCHS`、
  `GSV_S2_BATCH_SIZE` 都是环境变量，可在命令行覆盖。

## 已知坑

见 [`docs/TROUBLESHOOTING.md`](../docs/TROUBLESHOOTING.md) 第 6~10 节。
