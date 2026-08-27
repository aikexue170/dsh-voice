#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""GPT-SoVITS fine-tune dataset builder.

Takes a directory tree of `<name>.wav` + `<name>.lab` pairs (lab = UTF-8 text,
one line) and writes the training set expected by the GPT-SoVITS preprocessing
scripts:

    out-dir/
      wavs/<name>.wav
      train.txt          # one line per sample: <name>|<speaker>|<lang>|<text>

Placeholder handling follows the Star Rail 4.2 / 红血球 style labels:
  {F#female text}{M#male text}  -> choose the variant matching the file gender
  {RUBY_B#text} / {RUBY_E#}     -> keep text / drop marker
  {NICKNAME}                    -> 星 for female files, 穹 for male files
  {OTHER#text}                  -> keep text

Usage:
  python prepare_data.py --src /path/to/raw/dataset \
      --out-dir data --speaker my-speaker --lang ZH
  TTS_DATA_SRC=/path/to/raw python prepare_data.py
"""
import argparse
import contextlib
import os
import re
import shutil
import wave
from pathlib import Path

PLACEHOLDER_RE = re.compile(r"\{([A-Z_]+)#([^{}]*)\}")
EMPTY_TAG_RE = re.compile(r"\{([A-Z_]+)\}")
PUNCT_RE = re.compile(r"[\s，。！？、…～·「」『』—\-!?.,~…\(\)（）]")
FILENAME_GENDER_RE = re.compile(r"_m\.wav$", re.IGNORECASE)


def clean_text(text: str, gender: str) -> str:
    text = text.strip()

    def sub(m):
        tag, content = m.group(1), m.group(2)
        if tag in ("F", "M"):
            return content if tag == gender.upper() else ""
        if tag in ("RUBY_B",):
            return content
        if tag in ("RUBY_E",):
            return ""
        if tag == "NICKNAME":
            return "星" if gender == "f" else "穹"
        return content

    text = PLACEHOLDER_RE.sub(sub, text)
    text = EMPTY_TAG_RE.sub(
        lambda m: ("星" if gender == "f" else "穹") if m.group(1) == "NICKNAME" else "",
        text,
    )
    return re.sub(r"\s+", "", text)


def word_chars(text: str) -> int:
    return len(PUNCT_RE.sub("", text))


def build(src: Path, out_dir: Path, speaker: str, lang: str, min_chars: int,
          min_sec: float, max_sec: float) -> None:
    wavs_dir = out_dir / "wavs"
    wavs_dir.mkdir(parents=True, exist_ok=True)
    sources = [src] + [d for d in src.iterdir() if d.is_dir()]
    pairs = []
    for d in sources:
        for wav in sorted(d.glob("*.wav")):
            lab = wav.with_suffix(".lab")
            if lab.exists():
                pairs.append((d.name, wav, lab))

    print(f"found {len(pairs)} wav/lab pairs under {src}")

    seen = {}
    used = []
    skipped_dup = skipped_text = skipped_audio = 0
    for dname, wav, lab in pairs:
        name = wav.name
        if name in seen:
            skipped_dup += 1
            print(f"[dup] {dname}/{name} conflicts with {seen[name]}, skipped")
            continue
        gender = "m" if FILENAME_GENDER_RE.search(name) else "f"
        text = clean_text(lab.read_text(encoding="utf-8").strip(), gender)
        if "{" in text:
            skipped_text += 1
            print(f"[skip-text] {name}: placeholder remains: {text}")
            continue
        if word_chars(text) < min_chars:
            skipped_text += 1
            print(f"[skip-text] {name}: too few characters: {text!r}")
            continue
        try:
            with contextlib.closing(wave.open(str(wav))) as w:
                duration = w.getnframes() / w.getframerate()
            if duration < min_sec or duration > max_sec:
                skipped_audio += 1
                print(f"[skip-audio] {name}: duration {duration:.2f}s out of range")
                continue
        except Exception as exc:  # noqa: BLE001
            skipped_audio += 1
            print(f"[skip-audio] {name}: {exc}")
            continue
        shutil.copy2(wav, wavs_dir / name)
        seen[name] = dname
        used.append((name, text))

    used.sort(key=lambda item: item[0])
    train_txt = out_dir / "train.txt"
    train_txt.write_text(
        "\n".join(f"{name}|{speaker}|{lang}|{text}" for name, text in used) + "\n",
        encoding="utf-8",
    )

    total = 0.0
    for name, _ in used:
        with contextlib.closing(wave.open(str(wavs_dir / name))) as w:
            total += w.getnframes() / w.getframerate()
    print("=" * 50)
    print(f"kept {len(used)} samples / {total:.0f}s ({total / 60:.1f}min)")
    print(f"skipped: duplicate={skipped_dup} text={skipped_text} audio={skipped_audio}")
    print(f"output: {train_txt}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--src", default=os.environ.get("TTS_DATA_SRC"),
                        help="raw dataset directory (default: $TTS_DATA_SRC)")
    parser.add_argument("--out-dir", default=os.environ.get("TTS_DATA_OUT", "data"),
                        help="output dataset directory (default: ./data)")
    parser.add_argument("--speaker", default=os.environ.get("TTS_SPEAKER", "speaker"),
                        help="speaker id written to train.txt")
    parser.add_argument("--lang", default=os.environ.get("TTS_LANG", "ZH"),
                        help="language id written to train.txt (GPT-SoVITS uses ZH/JA/EN ...)")
    parser.add_argument("--min-chars", type=int, default=2,
                        help="minimum characters after removing punctuation")
    parser.add_argument("--min-sec", type=float, default=0.8)
    parser.add_argument("--max-sec", type=float, default=30.0)
    args = parser.parse_args()
    if not args.src:
        parser.error("--src is required (or set TTS_DATA_SRC)")
    build(Path(args.src).expanduser(), Path(args.out_dir).expanduser(),
          args.speaker, args.lang, args.min_chars, args.min_sec, args.max_sec)


if __name__ == "__main__":
    main()
