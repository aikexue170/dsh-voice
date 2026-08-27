#!/usr/bin/env python3
"""视频 → 中文字幕 (SRT) — 基于 Qwen3-ASR + Qwen3-ForcedAligner

用法:
    python transcribe.py 视频1.mp4 [视频2.mp4 ...]
    python transcribe.py 视频1.mp4 --output-dir ~/字幕输出 --max-line-chars 30

模型目录: ~/models/stt/  (Qwen3-ASR-1.7B + Qwen3-ForcedAligner-0.6B)
可用 --model-dir 覆盖，或设置环境变量 QWEN_ASR_MODEL_DIR / DSH_ASR_MODEL_DIR。
"""

import argparse
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

DEFAULT_MODEL_DIR = os.environ.get("QWEN_ASR_MODEL_DIR") or os.environ.get("DSH_ASR_MODEL_DIR") or "~/models/stt"
MODEL_DIR = Path(os.path.expanduser(DEFAULT_MODEL_DIR))
ASR_MODEL = MODEL_DIR / "Qwen3-ASR-1.7B"
ALIGNER_MODEL = MODEL_DIR / "Qwen3-ForcedAligner-0.6B"

# 去掉后不影响语义、只用于对齐的字符
PUNCT = "，。！？；：、,.!?;:…\"'\"'（）()《》<>「」『』—· \t\n"


def extract_audio(video: Path, out_wav: Path) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-i", str(video), "-vn", "-ac", "1", "-ar", "16000",
         "-f", "wav", str(out_wav)],
        check=True, capture_output=True,
    )


def ms_to_srt(ms: int) -> str:
    ms = max(0, int(ms))
    h, rem = divmod(ms, 3600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def align_text_to_units(text: str, units) -> dict:
    """把文本中的非标点字符按顺序映射到时间戳单元。

    单元可能是单个汉字，也可能是整个英文单词（如 "DeepSeek" 覆盖多个字符），
    所以按单元的字符长度累加定位其在文本中的区间，区间内所有字符共享该单元时间。
    要求：text 去标点/空白后的字符序列 == 所有单元文本拼接（已由模型保证）。
    """
    clean_idx = [i for i, ch in enumerate(text) if ch not in PUNCT]
    clean_chars = "".join(text[i] for i in clean_idx)
    mapping = {}
    pos = 0
    for u in units:
        unit_text = re.sub(r"\s+", "", u.text or "")
        if not unit_text:
            continue
        n = len(unit_text)
        if pos + n > len(clean_chars):
            break
        start_ms = int(float(u.start_time) * 1000)
        end_ms = int(float(u.end_time) * 1000)
        for k in range(pos, pos + n):
            mapping[clean_idx[k]] = (start_ms, end_ms)
        pos += n
    return mapping


def split_sentences(text: str) -> list:
    """按句末标点切句，返回 (句子文本, 是否完整句)。"""
    sentences = []
    cur = []
    for ch in text:
        cur.append(ch)
        if ch in "。！？!?；;":
            sentences.append("".join(cur))
            cur = []
    if cur:
        sentences.append("".join(cur))
    return sentences


def _find_wrap_index(line: str) -> int:
    """找折行点（返回折点字符索引，该字符留在上一行）。

    候选：中文标点、英文词边界空格（整词换行，跳过 "D S H" 缩写）、
    中英文交界处。取所有候选中最靠后的（行更满、折得更晚）。
    """
    best = -1
    for j in range(len(line) - 1, 0, -1):
        c = line[j]
        if c in "，、：":
            best = max(best, j)
        if c == " ":
            k = j + 1
            word_len = 0
            while k < len(line) and line[k].isascii() and line[k].isalpha():
                word_len += 1
                k += 1
            if word_len != 1:
                best = max(best, j)
        is_alpha_c = c.isascii() and c.isalpha()
        is_alpha_prev = line[j - 1].isascii() and line[j - 1].isalpha()
        if is_alpha_c != is_alpha_prev:
            best = max(best, j - 1)
    return best


def wrap_segment(text: str, max_chars: int) -> str:
    """段内自动换行：中文标点、英文词边界空格处折行，超长硬折。"""
    lines = []
    cur = ""
    soft_wrap_at = max(max_chars * 2 // 3, 1)
    for ch in text:
        cur += ch
        if ch in "，、：" and len(cur) >= soft_wrap_at:
            lines.append(cur.rstrip())
            cur = ""
        elif ch == " " and len(cur) >= soft_wrap_at:
            k = len(cur) - 2
            word_len = 0
            while k >= 0 and cur[k].isascii() and cur[k].isalpha():
                word_len += 1
                k -= 1
            if word_len != 1:
                lines.append(cur.rstrip())
                cur = ""
        elif len(cur) >= max_chars:
            stripped = cur.rstrip()
            j = _find_wrap_index(stripped)
            if j >= len(stripped) // 2:
                lines.append(stripped[:j + 1].rstrip())
                cur = stripped[j + 1:].lstrip()
            else:
                lines.append(stripped)
                cur = ""
    if cur:
        lines.append(cur)
    return "\n".join(lines)


def _split_with_word_guard(text: str, base_idx: int, mapping: dict,
                           max_chars: int, max_secs: float) -> list:
    """把一个（可能超长的）文本块切成字幕段。

    切段点优先级：句末标点 > 逗号/词边界（软切点）> 硬切（带英文词保护）。
    base_idx 为该块在全文中的起始索引（mapping 使用全文索引）。
    """
    def is_word_char(ch: str) -> bool:
        return ch.isascii() and ch.isalpha()

    segments = []
    i = 0
    n = len(text)
    while i < n:
        seg_text = ""
        seg_start = None
        seg_end = 0
        char_count = 0
        last_soft = 0
        cut = None
        for j in range(i, n):
            gi = base_idx + j
            ch = text[j]
            if gi in mapping:
                start, end = mapping[gi]
                if seg_start is None:
                    seg_start = start
                seg_end = end
                char_count += 1
            seg_text += ch
            if ch in "，、：" or (ch == " " and char_count > 1):
                last_soft = len(seg_text.rstrip())
            over_len = (char_count >= max_chars * 2 or
                        (char_count > 0 and seg_end - seg_start >= max_secs * 1000))
            if ch in "。！？!?；;":
                cut = len(seg_text.rstrip())
                break
            if over_len and last_soft >= char_count // 2:
                cut = last_soft
                break
            if over_len:
                stripped = seg_text.rstrip()
                k = len(stripped) - 1
                while k >= 0 and is_word_char(stripped[k]):
                    k -= 1
                if k < len(stripped) - 1:
                    cut = k + 1
                else:
                    cut = len(stripped)
                break
        else:
            cut = n - i
        head = seg_text[:cut].strip()
        if head and seg_start is not None:
            segments.append({"start": seg_start, "end": seg_end, "text": head})
        i += cut
        while i < n and (text[i] in PUNCT or text[i] == " "):
            i += 1
    return segments


def group_into_segments(text: str, units, max_chars: int, max_secs: float) -> list:
    """用字符级时间戳把带标点的文本切成字幕段（段内超长自动换行）。

    标点/空白不占时间，但保留在字幕文本里。
    """
    mapping = align_text_to_units(text, units)
    if not mapping:
        return []

    blocks = []
    cur_start = 0
    for i, ch in enumerate(text):
        if ch in "。！？!?；;" and i + 1 < len(text):
            blocks.append((cur_start, text[cur_start:i + 1]))
            cur_start = i + 1
    if cur_start < len(text):
        blocks.append((cur_start, text[cur_start:]))

    segments = []
    for base_idx, block in blocks:
        for seg in _split_with_word_guard(block, base_idx, mapping, max_chars, max_secs):
            seg["text"] = wrap_segment(seg["text"], max_chars)
            segments.append(seg)
    return segments


def write_srt(segments, srt_path: Path) -> None:
    lines = []
    for i, seg in enumerate(segments, 1):
        lines.append(str(i))
        lines.append(f"{ms_to_srt(seg['start'])} --> {ms_to_srt(seg['end'])}")
        lines.append(seg["text"])
        lines.append("")
    srt_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"[OK] {srt_path}  ({len(segments)} 条字幕)")


def main() -> None:
    parser = argparse.ArgumentParser(description="视频转中文字幕 (SRT)，基于 Qwen3-ASR")
    parser.add_argument("videos", nargs="+", help="视频文件路径")
    parser.add_argument("--output-dir", default=None,
                        help="SRT 输出目录（默认与视频同目录）")
    parser.add_argument("--max-line-chars", type=int, default=20,
                        help="单条字幕最大字数（默认 20）")
    parser.add_argument("--max-line-secs", type=float, default=8.0,
                        help="单条字幕最大时长秒数（默认 8）")
    parser.add_argument("--segment-secs", type=int, default=240,
                        help="转写分段时间戳段长秒数（默认 240，ForcedAligner 仅保证 5 分钟内精确）")
    parser.add_argument("--model-dir", default=None,
                        help="模型目录（默认 $QWEN_ASR_MODEL_DIR / $DSH_ASR_MODEL_DIR / ~/models/stt）")
    parser.add_argument("--asr-model", default="Qwen3-ASR-1.7B", help="ASR 模型子目录名")
    parser.add_argument("--aligner-model", default="Qwen3-ForcedAligner-0.6B", help="ForcedAligner 模型子目录名")
    parser.add_argument("--device", default="cuda:0", help="推理设备（默认 cuda:0，CPU 可传 cpu）")
    args = parser.parse_args()

    if args.model_dir:
        model_dir = Path(args.model_dir).expanduser()
    else:
        model_dir = MODEL_DIR
    asr_model = model_dir / args.asr_model
    aligner_model = model_dir / args.aligner_model

    for p in (asr_model, aligner_model):
        if not p.exists():
            sys.exit(f"[x] 找不到模型: {p}")

    import numpy as np
    import soundfile as sf
    import torch
    from qwen_asr import Qwen3ASRModel
    from qwen_asr.inference.qwen3_forced_aligner import ForcedAlignItem

    print(f"[*] 加载 Qwen3-ASR + ForcedAligner ({args.device}, bf16) ...")
    model = Qwen3ASRModel.from_pretrained(
        str(asr_model),
        dtype=torch.bfloat16,
        device_map=args.device,
        max_inference_batch_size=32,
        max_new_tokens=4096,
        forced_aligner=str(aligner_model),
        forced_aligner_kwargs=dict(
            dtype=torch.bfloat16,
            device_map=args.device,
        ),
    )

    for v in args.videos:
        video = Path(v)
        if not video.exists():
            print(f"[!] 文件不存在: {v}")
            continue
        output_dir = Path(args.output_dir) if args.output_dir else video.parent
        output_dir.mkdir(parents=True, exist_ok=True)
        print(f"[*] 处理 {video.name} ...")
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "audio.wav"
            extract_audio(video, wav)
            print(f"[*] 音频抽取完成 ({wav.stat().st_size / 1e6:.1f} MB)，分段转写 ...")
            audio, sr = sf.read(str(wav), dtype="float32")
            sr = int(sr)
            total = len(audio) / sr
            full_text = ""
            full_units = []
            offset = 0.0
            while offset < total:
                seg_audio = audio[int(offset * sr): int((offset + args.segment_secs) * sr)]
                if len(seg_audio) == 0:
                    break
                r = model.transcribe(
                    audio=(seg_audio, sr),
                    language=None,
                    return_time_stamps=True,
                )[0]
                if r.text:
                    full_text += r.text
                for u in (r.time_stamps or []):
                    full_units.append(ForcedAlignItem(
                        u.text,
                        float(u.start_time) + offset,
                        float(u.end_time) + offset,
                    ))
                offset += args.segment_secs
                print(f"[*] 分段 {offset - args.segment_secs:.0f}-{offset:.0f}s 完成 ({len(full_units)} 单元)")
        print(f"[*] 总时间戳单元: {len(full_units)}")
        if not full_units:
            print(f"[!] 未获得时间戳: {video}")
            continue
        segments = group_into_segments(
            full_text, full_units, args.max_line_chars, args.max_line_secs
        )
        if not segments:
            print(f"[!] 无有效字幕: {video}")
            continue
        srt_path = output_dir / (video.stem + ".srt")
        write_srt(segments, srt_path)


if __name__ == "__main__":
    main()
