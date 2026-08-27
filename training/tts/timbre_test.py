#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Timbre-following experiment for GPT-SoVITS v2ProPlus.

Loads one model, then synthesizes text with an arbitrary reference audio. In
v2ProPlus the reference audio mainly decides the timbre/prosody, while the
trained model affects pronunciation texture and naturalness. Use this script
to verify what a fine-tuned checkpoint actually contributes before deciding
which model should stay resident.

Example:

  python timbre_test.py --gpt-weights GPT_weights_v2ProPlus/my-gpt.ckpt \\
      --sovits-weights SoVITS_weights_v2ProPlus/my-sovits.pth \\
      --ref-audio voices/some-other-voice.wav \\
      --prompt-text "参考音频逐字台词" \\
      --text "需要帮手吗？我来啦！"
"""
import argparse
import os
import sys
import wave
from pathlib import Path

import numpy as np

DEFAULT_REPO = os.environ.get("GSV_REPO", os.path.expanduser("~/gpt-sovits"))


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--repo", default=DEFAULT_REPO, help="GPT-SoVITS repo root")
    p.add_argument("--config", default="GPT_SoVITS/configs/tts_infer.yaml", help="tts_infer yaml, relative to repo or absolute")
    p.add_argument("--gpt-weights", required=True, help="t2s/GPT ckpt to load")
    p.add_argument("--sovits-weights", required=True, help="SoVITS pth to load")
    p.add_argument("--text", required=True, help="text to synthesize")
    p.add_argument("--ref-audio", required=True, help="reference wav (3~10s)")
    p.add_argument("--prompt-text", required=True, help="verbatim transcript of the reference wav")
    p.add_argument("--lang", default="zh", help="language id (default: zh)")
    p.add_argument("--out", default="/tmp/timbre-test.wav")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    repo = Path(args.repo).expanduser().resolve()
    sys.path.insert(0, str(repo))
    sys.path.insert(0, str(repo / "GPT_SoVITS"))
    os.chdir(repo)

    from GPT_SoVITS.TTS_infer_pack.TTS import TTS, TTS_Config

    config_path = Path(args.config)
    if not config_path.is_absolute():
        config_path = repo / config_path
    tts = TTS(TTS_Config(str(config_path)))
    tts.init_t2s_weights(args.gpt_weights)
    tts.init_vits_weights(args.sovits_weights)

    req = {
        "text": args.text,
        "text_lang": args.lang,
        "text_split_method": "cut5",
        "batch_size": 1,
        "speed_factor": 1.0,
        "media_type": "wav",
        "streaming_mode": False,
        "return_fragment": False,
        "fixed_length_chunk": False,
        "ref_audio_path": args.ref_audio,
        "prompt_text": args.prompt_text,
        "prompt_lang": args.lang,
    }
    data = list(tts.run(req))
    if not data:
        sys.exit("[x] TTS returned no audio")
    sr, _ = data[0]
    out = Path(args.out).expanduser()
    out.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        for _, chunk in data:
            f.writeframes(np.asarray(chunk, dtype=np.int16).tobytes())
    print("saved:", out)


if __name__ == "__main__":
    main()
