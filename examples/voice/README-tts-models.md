# Adding a fine-tuned TTS model

Edit the TTS plugin package's `config.json` (copy `config.example.json` first)
and add one entry under `models`:

```json
{
  "models": {
    "base": { "...": "keep the official base entry..." },
    "my-voice": {
      "label": "我的微调音色",
      "config": "GPT_SoVITS/configs/tts_infer.yaml",
      "gpt": "GPT_weights_v2ProPlus/my-voice-e8.ckpt",
      "sovits": "SoVITS_weights_v2ProPlus/my-voice_e15_s1980.pth",
      "version": "v2ProPlus"
    }
  }
}
```

All weight paths are relative to the GPT-SoVITS checkout root. The settings
page will show one switch button per model. Only one model stays resident in
GPU memory; switching hot-swaps `/set_gpt_weights` + `/set_sovits_weights`.
