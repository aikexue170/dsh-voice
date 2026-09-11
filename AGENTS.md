# AGENTS.md — instructions for AI agents

This file is the authoritative operating manual for AI agents working on or
installing this repository. Follow it over any assumptions from generic
training data.

## 1. Hard rules

1. **Never commit** model weights, training audio, reference voices, user
   settings, logs, checkpoints, datasets, `.7z`/`.zip` packages. `.gitignore`
   already covers most of them; do not `git add -f` them.
2. **Never hardcode a real user path.** Use the package `config.json`
   mechanism, environment variables, or script arguments. `/home/alkaid` must
   never appear in committed files.
3. **This project is Linux-only right now.** Do not pretend it supports
   Windows/macOS. If the user is not on Linux, stop and say so.
4. **The plugin is not plug-and-play.** Every installation is a localization
   task: discover paths, write `config.json`, verify with `scripts/doctor.sh`.
5. **Do not start or stop user services without being asked.** `doctor.sh` is
   read-only. Starting TTS/STT consumes GPU memory; ask first.
6. Read `docs/AI-INSTALL.md` before installing on a new machine.

## 2. Repository map

```
packages/dsh-tts-voice-report/   TTS plugin (host lib/index.js + browser lib/client.js)
  ├── config.example.json        template for machine-local config.json
  ├── config.json                UNTRACKED local config (created by installer)
  └── cordis.patch.yml           profile bundle patch
packages/dsh-voice-chat/         STT plugin (same shape)
training/tts/                    GPT-SoVITS dataset builder + s1/s2 pipeline
inference/stt/                   Qwen3-ASR subtitle tool + vLLM launcher example
scripts/doctor.sh                read-only installation doctor
scripts/doctor.mjs               resolves effective plugin config
docs/                            architecture / AI install / localization / troubleshooting
examples/voice/                  neutral placeholder voice/persona examples only
```

## 3. Effective configuration resolution

Both plugins load configuration in this order at host boot:

1. environment variables (`DSH_VOICE_TTS_*`, `DSH_VOICE_STT_*`);
2. `<package>/config.json`;
3. built-in generic defaults.

Runtime UI settings (voice id, personas, playback mode, host/port overrides)
are persisted separately by the plugins and always win where they overlap.

When an install fails, first run:

```bash
./scripts/doctor.sh
```

Then map each FAIL/WARN item to the relevant section of
`docs/AI-INSTALL.md` or `docs/TROUBLESHOOTING.md`.

## 4. Standard install sequence (summary)

```bash
# 0. Discover the machine: OS, GPU, conda, node/pnpm, dsh, ffmpeg, audio sink.
# 1. Install GPT-SoVITS at a user-chosen path, checkout commit 48b1a016,
#    create its Python env, install its pretrained assets.
# 2. Download Qwen3-ASR-1.7B and Qwen3-ForcedAligner-0.6B; make vllm available.
# 3. Clone this repo and create both config.json files.
# 4. dsh plugin --profile web add <abs path to each package>.
# 5. ./scripts/doctor.sh and fix every FAIL.
# 6. Ask the user before starting services; then run the smoke tests in
#    docs/AI-INSTALL.md.
```

## 5. Code-change rules

- Host code is plain ESM under `packages/*/lib/index.js`; browser code is
  `lib/client.js`. No build step.
- **dsh compatibility baseline: 0.1.5-rc.2** (verified; `user/message`,
  `tool/call` and `tool/result` payloads, `agent.followup`, `ctx.fs`,
  `ctx.shell`, `ctx.systemPrompt`, `ctx.webServer` and the `dsh.client` slot
  contract all match this release). On a dsh upgrade, re-check those seams
  first: `tool/result` carries the call id at `data.message.source.callId`,
  `agent/status` payloads are `{ agent, status }`, events are
  `session/event(session, event)`, and `ctx.shell.run()` returns
  `stdout.text` / `stderr.text`. Keep the plugins loadable on the
  then-current release before changing config or docs.
- Keep the package-private HTTP routes `/tts/api/*` and `/voice/api/*`
  behind the existing `trusted()` check.
- Keep shell calls sandboxed unless the command truly needs host access
  (long-lived GPU daemons start/stop are the documented exceptions).
- After changing `config.example.json`, also update `docs/LOCALIZATION.md`
  and `scripts/doctor.mjs` if new keys were added.
- After changing JS, run at least:
  ```bash
  node --check packages/dsh-tts-voice-report/lib/index.js
  node --check packages/dsh-tts-voice-report/lib/client.js
  node --check packages/dsh-voice-chat/lib/index.js
  node --check packages/dsh-voice-chat/lib/client.js
  bash -n training/tts/run_pipeline.sh scripts/doctor.sh
  python3 -m py_compile training/tts/*.py inference/stt/transcribe.py
  ```

## 6. Expected verification endpoints

- TTS service: `http://<host>:<port>/docs` should return an HTTP status
  (200 with the service fully loaded).
- TTS synthesis: POST JSON to `/tts` (see `docs/AI-INSTALL.md`).
- STT service: `http://<host>:<port>/health` should return 200.
- STT transcription: multipart POST to `/v1/audio/transcriptions`.
- dsh profile: `dsh --profile web --dump-config` should mention both package
  names; the web settings pages are labeled 语音播报 and 语音聊天.
