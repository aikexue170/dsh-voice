#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Standalone GPT-SoVITS inference smoke test (does not touch a running api_v2).

Typical use after fine-tuning:

  GSV_REPO=~/gpt-sovits \\
  python test_trained.py --gpt-weights GPT_weights_v2ProPlus/my-gpt.ckpt \\
      --sovits-weights SoVITS_weights_v2ProPlus/my-sovits.pth \\
      --ref-audio voices/my-voice.wav --prompt-text "参考音频的逐字台词" \\
      "这是一段训练后推理测试。"

Run with no --gpt-weights/--sovits-weights to use the weights embedded in the
TTS config file instead.
"""
import argparse
import os
import sys
import wave
from pathlib import Path

import numpy as np

DEFAULT_REPO = os.environ.get("GSV_REPO", os.path.expanduser("~/gpt-sovits"))
DEFAULT_CONFIG = os.environ.get("TTS_CONFIG", "GPT_SoVITS/configs/tts_infer.yaml")
DEFAULT_TEXT = "你好，这是训练后语音推理测试。如果听到这句话，说明链路正常。"


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("text", nargs="?", default=DEFAULT_TEXT, help="text to synthesize")
    p.add_argument("--repo", default=DEFAULT_REPO, help=f"GPT-SoVITS repo root (default: {DEFAULT_REPO})")
    p.add_argument("--config", default=DEFAULT_CONFIG, help="tts_infer yaml, relative to --repo or absolute")
    p.add_argument("--gpt-weights", default=os.environ.get("TTS_GPT_WEIGHTS", ""), help="t2s/GPT ckpt (optional)")
    p.add_argument("--sovits-weights", default=os.environ.get("TTS_SOVITS_WEIGHTS", ""), help="SoVITS pth (optional)")
    p.add_argument("--ref-audio", default=os.environ.get("TTS_REF_AUDIO", ""), help="3~10s reference wav (recommended, required for best v2ProPlus output)")
    p.add_argument("--prompt-text", default=os.environ.get("TTS_PROMPT_TEXT", ""), help="verbatim transcript of --ref-audio")
    p.add_argument("--lang", default="zh", help="text/prompt language id (default: zh)")
    p.add_argument("--out", default=os.environ.get("TTS_TEST_OUT", "/tmp/tts-test.wav"))
    return p.parse_args()


def write_wav(path: Path, sample_rate: int, chunks) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sample_rate)
        for chunk in chunks:
            f.writeframes(chunk.astype(np.int16).tobytes() if hasattr(chunk, "astype") else chunk)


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

    if bool(args.gpt_weights) != bool(args.sovits_weights):
        sys.exit("[x] --gpt-weights and --sovits-weights must be provided together")
    if args.gpt_weights:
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
    }
    if args.ref_audio:
        if not args.prompt_text:
            sys.exit("[x] --ref-audio requires --prompt-text (verbatim reference transcript)")
        req["ref_audio_path"] = args.ref_audio
        req["prompt_text"] = args.prompt_text
        req["prompt_lang"] = args.lang

    data = list(tts.run(req))
    if not data:
        sys.exit("[x] TTS returned no audio")
    sr, first = data[0]
    frames = [np.asarray(chunk, dtype=np.int16) for _, chunk in data]
    write_wav(Path(args.out).expanduser(), sr, frames)
    total = sum(len(x) for x in frames) / sr
    print(f"saved: {args.out} ({sr} Hz, {total:.1f}s)")


if __name__ == "__main__":
    main()
