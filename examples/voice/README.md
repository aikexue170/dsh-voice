# Voice library examples

The TTS plugin's voice library is a plain directory (default:
`<gpt-sovits-repo>/voices`). Each voice consists of:

| file | required | meaning |
|---|---|---|
| `<id>.wav` | yes | 3~10 s, clean single-speaker reference audio (16k/32k mono) |
| `<id>.txt` | strongly recommended | verbatim transcript of the reference audio, including punctuation |
| `<id>.json` | optional | sidecar metadata, see below |

Do NOT commit your own voice recordings to this repository. The files in this
directory are placeholder examples only.
