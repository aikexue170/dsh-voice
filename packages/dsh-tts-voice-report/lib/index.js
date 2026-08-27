/**
 * dsh-tts-voice-report — host half.
 *
 * Solidified GPT-SoVITS v2ProPlus voice-broadcast plugin:
 *  - `voice_report` model tool (synthesize a short report with the selected
 *    voice, loudness-normalize, play from the default audio device);
 *  - a systemPrompt context ("broadcast timing policy") that tells the agent
 *    when it MUST announce via voice_report;
 *  - a fenced /tts/api HTTP route serving the browser settings page
 *    (settings read/write, voice library, service start/stop, preview).
 *
 * Function plugin: named exports (name/inject/apply), no default export.
 * Plain ESM JavaScript — no build step; edit and refresh to iterate.
 */

import { createRequire } from 'node:module'
import { loadTtsConfig } from './config.js'
const require = createRequire(import.meta.url)

export const name = 'tts-voice-report'

export const inject = ['fs', 'shell', 'tools', 'systemPrompt', 'webServer']

export function apply(ctx) {
  const fs = ctx.fs
  const shell = ctx.shell
  const logger = ctx.logger

  // Static deployment configuration. Resolution order:
  // env vars (DSH_VOICE_TTS_*) > package config.json > built-in defaults.
  // Everything in here is a machine-local value; there is no one-size-fits-all
  // default. See config.example.json and docs/LOCALIZATION.md.
  const CFG = loadTtsConfig()
  const REPO = CFG.repo
  const TMP_DIR = CFG.tmpDir
  const SETTINGS_FILE = CFG.settingsFile
  const PID_FILE = CFG.pidFile
  const LOG_FILE = CFG.logFile
  // Leading silence prepended to every output wav. Bluetooth A2DP sinks
  // suspend when idle and take a few hundred ms to re-establish the stream;
  // during that window the first words are dropped. A 1s lead-in absorbs the
  // window and reads as a natural pause before speaking.
  const LEAD_IN_MS = 1000
  // Deterministic inter-sentence pause: the text is split after sentence-ending
  // punctuation, each segment is synthesized separately, then a fixed silence
  // gap is inserted between segments (the model's own punctuation pauses vary 0.2~0.6s).
  const DEFAULT_SENTENCE_GAP_MS = 350
  // Streaming playback mode: GPT-SoVITS /tts `streaming_mode` level (2 = medium
  // quality, fast first chunk) and the FIXED playback sample rate the streamed
  // PCM is resampled to. Resampling to a constant rate decouples playback from
  // the model's native output rate (32 kHz for v2ProPlus) so the player pipeline
  // never needs to probe it.
  const STREAMING_LEVEL = 2
  const STREAM_PLAY_RATE = 48000
  // Playback modes: 'streaming' (default; each sentence streamed chunk-by-chunk
  // and played as it arrives — fastest first word, ~0.3~0.5s of synthesis
  // latency, slightly lower synthesis quality), 'parallel' (all sentences
  // synthesized concurrently, first played the moment it is ready — full
  // quality, first word after the first sentence), 'serial' (legacy: sentences
  // synthesized one-by-one, concatenated, played as one file — first word after
  // ALL sentences).
  const DEFAULT_PLAYBACK_MODE = 'streaming'
  const PLAYBACK_MODES = ['serial', 'parallel', 'streaming']
  const DEFAULT_CHARACTER = CFG.defaultCharacter
  const DEFAULT_NOTIFY_POLICY = CFG.defaultNotifyPolicy
  const DEFAULT_SERVICE = {
    host: CFG.defaultService.host,
    port: CFG.defaultService.port,
    condaEnv: CFG.defaultService.condaEnv,
    launchArgs: CFG.defaultService.launchArgs,
    workdir: CFG.defaultService.workdir
  }
  // TTS model registry, loaded from package config.json. Only ONE model may be
  // resident on the GPU at a time: the service runs a single api_v2 instance,
  // and switching models either hot-swaps the weights on the running process
  // (api_v2 /set_gpt_weights + /set_sovits_weights) or is applied at the next
  // service start via `config`.
  const MODELS = CFG.models
  const DEFAULT_MODEL = CFG.defaultModel
  // Emotion-tagged reference registry for voice_report: the same model keeps
  // the timbre while a per-emotion reference audio carries the prosody (the
  // same mechanism as zero-shot timbre-following). `calm` is intentionally NOT
  // mapped — it falls through to settings.voiceId (the default voice library
  // entry).
  const EMOTIONS = CFG.emotions
  const DEFAULT_EMOTION_REFS = CFG.defaultEmotionRefs
  const DEFAULT_VOICES_DIR = CFG.defaultVoicesDir

  // The plugin's shell/fs calls are agentless: without an explicit policy the
  // file sandbox falls back to the deployment default (workspace-write rooted
  // at the host process cwd, which is NOT this plugin's working directory).
  // Stamp every mutating call with workspace-write rooted at the common
  // ancestor of REPO, the settings file and the configured voices directory.
  function writePolicy(voicesDir) {
    const paths = [
      REPO.split('/'),
      SETTINGS_FILE.split('/'),
      (typeof voicesDir === 'string' && voicesDir.length > 0 ? voicesDir : REPO).split('/')
    ]
    const n = Math.min.apply(null, paths.map((p) => p.length))
    let i = 0
    outer: while (i < n) {
      for (let k = 0; k < paths.length; k++) if (paths[k][i] !== paths[0][i]) break outer
      i++
    }
    return { mode: 'workspace-write', workspaceRoot: '/' + paths[0].slice(0, i).join('/') }
  }

  // ── settings normalization (shared by sync + async readers) ────────────
  // Schema v2: characters = [{ id, text }], characterId = selected persona id.
  // Legacy: a single `character` string migrates to one "default" persona.

  function normalizeCharacters(input, fallbackText) {
    const out = []
    const seen = {}
    if (Array.isArray(input)) {
      for (const entry of input) {
        if (entry === null || typeof entry !== 'object') continue
        let id = typeof entry.id === 'string' ? entry.id.trim() : ''
        const text = typeof entry.text === 'string' ? entry.text : ''
        if (id === '' || seen[id] !== undefined) id = 'persona-' + (out.length + 1)
        while (seen[id] !== undefined) id += '_'
        seen[id] = true
        out.push({ id: id, text: text })
      }
    }
    if (out.length === 0) out.push({ id: 'default', text: fallbackText })
    return out
  }

  function characterTextOf(settings) {
    const list = Array.isArray(settings.characters) ? settings.characters : null
    if (list === null || list.length === 0) return DEFAULT_CHARACTER
    let text = ''
    for (const entry of list) {
      if (entry.id === settings.characterId) { text = entry.text; break }
    }
    if (text === '') text = list[0].text
    return text !== undefined && text.trim() !== '' ? text : DEFAULT_CHARACTER
  }

  function normalizeSettings(parsed) {
    const settings = {
      voiceId: 'default',
      characters: [{ id: 'default', text: DEFAULT_CHARACTER }],
      characterId: 'default',
      character: DEFAULT_CHARACTER,
      notifyPolicy: DEFAULT_NOTIFY_POLICY,
      voicesDir: DEFAULT_VOICES_DIR,
      outputDevice: '',
      sentenceGapMs: DEFAULT_SENTENCE_GAP_MS,
      playbackMode: DEFAULT_PLAYBACK_MODE,
      activeModel: DEFAULT_MODEL,
      emotionRefs: Object.assign({}, DEFAULT_EMOTION_REFS),
      service: {
        host: DEFAULT_SERVICE.host,
        port: DEFAULT_SERVICE.port,
        condaEnv: DEFAULT_SERVICE.condaEnv,
        launchArgs: DEFAULT_SERVICE.launchArgs,
        workdir: DEFAULT_SERVICE.workdir
      }
    }
    if (parsed !== null && typeof parsed === 'object') {
      if (typeof parsed.voiceId === 'string' && parsed.voiceId.length > 0) settings.voiceId = parsed.voiceId
      if (typeof parsed.notifyPolicy === 'string') settings.notifyPolicy = parsed.notifyPolicy
      if (typeof parsed.voicesDir === 'string' && parsed.voicesDir.length > 0) settings.voicesDir = parsed.voicesDir
      if (typeof parsed.outputDevice === 'string') settings.outputDevice = parsed.outputDevice
      const gap = Number(parsed.sentenceGapMs)
      if (Number.isInteger(gap) && gap >= 0 && gap <= 3000) settings.sentenceGapMs = gap
      if (PLAYBACK_MODES.indexOf(parsed.playbackMode) !== -1) settings.playbackMode = parsed.playbackMode
      if (typeof parsed.activeModel === 'string' && MODELS[parsed.activeModel] !== undefined) settings.activeModel = parsed.activeModel
      if (parsed.emotionRefs !== null && typeof parsed.emotionRefs === 'object' && !Array.isArray(parsed.emotionRefs)) {
        for (const k of Object.keys(parsed.emotionRefs)) {
          if (typeof parsed.emotionRefs[k] === 'string' && parsed.emotionRefs[k].length > 0) settings.emotionRefs[k] = parsed.emotionRefs[k]
        }
      }
      if (parsed.service !== null && typeof parsed.service === 'object') {
        if (typeof parsed.service.host === 'string' && parsed.service.host.length > 0) settings.service.host = parsed.service.host
        const port = Number(parsed.service.port)
        if (Number.isInteger(port) && port > 0 && port < 65536) settings.service.port = port
        if (typeof parsed.service.condaEnv === 'string' && parsed.service.condaEnv.length > 0) settings.service.condaEnv = parsed.service.condaEnv
        if (typeof parsed.service.launchArgs === 'string' && parsed.service.launchArgs.length > 0) settings.service.launchArgs = parsed.service.launchArgs
        if (typeof parsed.service.workdir === 'string' && parsed.service.workdir.length > 0) settings.service.workdir = parsed.service.workdir
      }
      const legacy = typeof parsed.character === 'string' && parsed.character.trim() !== '' ? parsed.character : ''
      settings.characters = normalizeCharacters(parsed.characters, legacy !== '' ? legacy : DEFAULT_CHARACTER)
      let characterId = typeof parsed.characterId === 'string' ? parsed.characterId.trim() : ''
      if (characterId === '' || !settings.characters.some((c) => c.id === characterId)) {
        characterId = settings.characters[0].id
      }
      settings.characterId = characterId
      settings.character = characterTextOf(settings)
    }
    return settings
  }

  async function loadSettings() {
    let parsed = null
    try {
      const raw = await fs.readText(await fs.resolve(SETTINGS_FILE))
      parsed = JSON.parse(raw)
    } catch (err) {
      // first run: no settings file yet, defaults apply
    }
    return normalizeSettings(parsed)
  }

  async function persistSettings(next) {
    const payload = {
      voiceId: next.voiceId,
      characters: next.characters,
      characterId: next.characterId,
      notifyPolicy: next.notifyPolicy,
      voicesDir: next.voicesDir,
      outputDevice: next.outputDevice,
      sentenceGapMs: next.sentenceGapMs,
      playbackMode: next.playbackMode,
      activeModel: next.activeModel,
      emotionRefs: next.emotionRefs,
      service: next.service
    }
    const target = await fs.resolve(SETTINGS_FILE)
    const text = JSON.stringify(payload, null, 2) + '\n'
    let info
    try { info = await fs.stat(target) } catch (err) { info = undefined }
    const intent = info !== undefined
      ? { kind: 'replaceIfVersion', version: info.version }
      : { kind: 'createIfAbsent' }
    return await fs.writeText(target, text, intent, undefined, writePolicy(next.voicesDir))
  }

  async function listVoices(voicesDir) {
    const voices = []
    try {
      const entries = await fs.listDir(await fs.resolve(voicesDir))
      for (const entry of entries) {
        if (entry.type !== 'file') continue
        const match = /^([^.]+)\.wav$/i.exec(entry.name)
        if (match === null) continue
        let name = match[1]
        try {
          const side = JSON.parse(await fs.readText(await fs.resolve(voicesDir + '/' + match[1] + '.json')))
          if (side && typeof side.label === 'string' && side.label.length > 0) name = side.label
        } catch (err) { /* no sidecar file */ }
        voices.push({ id: match[1], name: name })
      }
    } catch (err) {
      return voices
    }
    return voices
  }

  async function resolveVoice(settings, voiceId) {
    const id = typeof voiceId === 'string' && voiceId.length > 0 ? voiceId : settings.voiceId
    const wavPath = settings.voicesDir + '/' + id + '.wav'
    let info
    try { info = await fs.stat(await fs.resolve(wavPath)) } catch (err) { info = undefined }
    if (info === undefined || info.type !== 'file') return null
    let promptText = ''
    try {
      promptText = (await fs.readText(await fs.resolve(settings.voicesDir + '/' + id + '.txt'))).trim()
    } catch (err) {
      promptText = ''
    }
    // Per-voice sidecar (voices/<id>.json): {label, ttsUrl, lang}
    // ttsUrl routes this voice to a dedicated TTS service instance
    // (e.g. a fine-tuned model on another port).
    // lang sets the /tts text_lang + prompt_lang for this voice (default 'zh').
    let ttsUrl = ''
    let label = ''
    let lang = ''
    try {
      const side = JSON.parse(await fs.readText(await fs.resolve(settings.voicesDir + '/' + id + '.json')))
      if (side && typeof side.ttsUrl === 'string') ttsUrl = side.ttsUrl
      if (side && typeof side.label === 'string') label = side.label
      if (side && typeof side.lang === 'string' && side.lang.length > 0) lang = side.lang
    } catch (err) { /* no sidecar file */ }
    return { id: id, wav: wavPath, promptText: promptText, ttsUrl: ttsUrl, label: label, lang: lang }
  }

  async function serviceStatus(settings, docsUrl) {
    const s = settings.service
    const url = docsUrl || 'http://' + s.host + ':' + s.port + '/docs'
    try {
      const spec = shell.resolve({
        command: 'code=$(curl -s -m 3 -o /dev/null -w "%{http_code}" "' + url + '"); echo "$code"',
        workdir: settings.service.workdir,
        timeoutMs: 10000,
        sandboxPolicy: writePolicy(settings.voicesDir)
      })
      const run = await shell.run(spec)
      const code = run.stdout.text.trim()
      return { online: code !== '' && code !== '000', code: code }
    } catch (err) {
      return { online: false, code: '000' }
    }
  }

  async function pidAlive(pid) {
    try {
      const spec = shell.resolve({
        command: 'kill -0 "$GSV_PID" 2>/dev/null && echo 1 || echo 0',
        workdir: REPO,
        timeoutMs: 5000,
        env: { GSV_PID: pid },
        sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: '/' }
      })
      const run = await shell.run(spec)
      return run.stdout.text.trim() === '1'
    } catch (err) {
      return false
    }
  }

  // GET against the running api_v2 (weight hot-swap endpoints). Returns
  // {code, body} where body is the response head (truncated) for error text.
  async function apiGet(settings, path) {
    const s = settings.service
    const url = 'http://' + s.host + ':' + s.port + path
    const spec = shell.resolve({
      command: 'tmp=$(mktemp); code=$(curl -s -m 120 -o "$tmp" -w "%{http_code}" "' + url + '"); body=$(head -c 300 "$tmp" 2>/dev/null); rm -f "$tmp"; echo "$code"; echo "$body"',
      workdir: s.workdir,
      timeoutMs: 130000,
      sandboxPolicy: writePolicy(settings.voicesDir)
    })
    const run = await shell.run(spec)
    const lines = run.stdout.text.trim().split('\n')
    return { code: (lines[0] || '').trim(), body: lines.slice(1).join(' ').trim() }
  }

  let counter = 0

  // /tts URL for a voice: per-voice override (sidecar ttsUrl) wins over the
  // default service endpoint, so fine-tuned-model instances can run alongside.
  function voiceTtsUrl(settings, voice) {
    if (voice && typeof voice.ttsUrl === 'string' && voice.ttsUrl.length > 0) return voice.ttsUrl
    return 'http://' + settings.service.host + ':' + settings.service.port + '/tts'
  }

  function voiceDocsUrl(settings, voice) {
    const u = voiceTtsUrl(settings, voice)
    return u.replace(/\/tts$/, '/docs')
  }

  function splitSentences(text) {
    const parts = text.split(/(?<=[。！？!?])/)
    return parts.filter((p) => p !== null && p.replace(/[。！？!?…、，,.!?:；;—~～\s"'“”‘’「」『』《》（）()【】\[\]]+/g, '') !== '')
  }

  // Write one /tts request body per sentence to $TMP_DIR/seg-<stamp>-<i>.json so
  // the bash synthesis loops can curl them. Returns the segment count. When
  // `streaming` is true each body requests GPT-SoVITS streaming_mode so the
  // response is a wav header + incremental raw PCM chunks.
  async function writeSegs(text, settings, voice, stamp, gapMs, streaming) {
    const segments = gapMs > 0 ? splitSentences(text) : [text]
    for (let i = 0; i < segments.length; i++) {
      const lang = voice.lang !== '' ? voice.lang : 'zh'
    const bodyObj = {
        text: segments[i],
        text_lang: lang,
        ref_audio_path: voice.wav,
        prompt_text: voice.promptText,
        prompt_lang: lang,
        media_type: 'wav',
        speed_factor: 1.0
      }
      if (streaming) bodyObj.streaming_mode = STREAMING_LEVEL
      const body = JSON.stringify(bodyObj)
      const segTarget = await fs.resolve(TMP_DIR + '/seg-' + stamp + '-' + i + '.json')
      await fs.writeText(segTarget, body, { kind: 'createIfAbsent' }, undefined, writePolicy(settings.voicesDir))
    }
    return segments.length
  }

  async function synthesize(text, settings, voiceIdOverride) {
    const voice = await resolveVoice(settings, voiceIdOverride)
    if (voice === null) {
      return { ok: false, stage: 'voice', message: '当前选择的音色不存在：' + (voiceIdOverride || settings.voiceId) + '（请在设置页选择有效音色）' }
    }
    counter += 1
    const stamp = Date.now() + '-' + counter
    const wavPath = TMP_DIR + '/out-' + stamp + '.wav'
    const s = settings.service
    const gapMs = Number.isInteger(settings.sentenceGapMs) ? settings.sentenceGapMs : 0
    // Sentence splitting for a deterministic inter-sentence pause.
    // The model's own punctuation pauses are unreliable (measured 0.2~0.6s),
    // so with gapMs > 0 each sentence is synthesized separately and a fixed
    // silence is spliced between segments.
    const n = await writeSegs(text, settings, voice, stamp, gapMs, false)
    const ttsUrl = voiceTtsUrl(settings, voice)
    const command = [
      'set -e',
      'mkdir -p "$GSV_TMP"',
      'i=0',
      'while [ $i -lt $GSV_N ]; do',
      '  code=$(curl -sS -m 100 -o "$GSV_TMP/raw-$GSV_STAMP-$i.wav" -w "%{http_code}" -X POST "$GSV_URL" -H "Content-Type: application/json" --data-binary @"$GSV_TMP/seg-$GSV_STAMP-$i.json")',
      '  if [ "$code" != "200" ]; then echo "TTS_HTTP_$code segment $i:"; head -c 500 "$GSV_TMP/raw-$GSV_STAMP-$i.wav"; exit 1; fi',
      '  test -s "$GSV_TMP/raw-$GSV_STAMP-$i.wav"',
      '  i=$((i+1))',
      'done',
      'PRE="$GSV_TMP/raw-$GSV_STAMP-0.wav"',
      'if [ "$GSV_N" -gt 1 ]; then',
      '  SR=$(ffprobe -v error -select_streams a:0 -show_entries stream=sample_rate -of csv=p=0 "$GSV_TMP/raw-$GSV_STAMP-0.wav")',
      '  ffmpeg -v error -y -f lavfi -i "anullsrc=r=$SR:cl=mono" -t $GSV_GAP_S -c:a pcm_s16le -ar $SR "$GSV_TMP/sil-$GSV_STAMP.wav"',
      '  : > "$GSV_TMP/list-$GSV_STAMP.txt"',
      '  i=0',
      '  while [ $i -lt $GSV_N ]; do',
      "    echo file \"$GSV_TMP/raw-$GSV_STAMP-$i.wav\" >> \"$GSV_TMP/list-$GSV_STAMP.txt\"",
      "    if [ $i -lt $((GSV_N-1)) ]; then echo file \"$GSV_TMP/sil-$GSV_STAMP.wav\" >> \"$GSV_TMP/list-$GSV_STAMP.txt\"; fi",
      '    i=$((i+1))',
      '  done',
      '  ffmpeg -v error -y -f concat -safe 0 -i "$GSV_TMP/list-$GSV_STAMP.txt" -c:a pcm_s16le "$GSV_TMP/pre-$GSV_STAMP.wav"',
      '  PRE="$GSV_TMP/pre-$GSV_STAMP.wav"',
      'fi',
      'ffmpeg -v error -y -i "$PRE" -af "adelay=' + LEAD_IN_MS + ':all=1,loudnorm=I=-16:TP=-1.5:LRA=11" "$GSV_WAV"',
      'rm -f "$GSV_TMP"/raw-$GSV_STAMP-*.wav "$GSV_TMP"/seg-$GSV_STAMP-*.json "$GSV_TMP"/sil-$GSV_STAMP.wav "$GSV_TMP"/list-$GSV_STAMP.txt "$GSV_TMP"/pre-$GSV_STAMP.wav',
      'wc -c < "$GSV_WAV"'
    ].join('\n')
    const spec = shell.resolve({
      command: command,
      workdir: s.workdir,
      timeoutMs: 120000 + 30000 * (n - 1),
      env: { GSV_TMP: TMP_DIR, GSV_WAV: wavPath, GSV_URL: ttsUrl, GSV_N: String(n), GSV_STAMP: stamp, GSV_GAP_S: (gapMs / 1000).toFixed(2) },
      sandboxPolicy: writePolicy(settings.voicesDir)
    })
    const run = await shell.run(spec)
    if (run.exitCode !== 0 || run.timedOut || run.aborted) {
      const detail = (run.stdout.text + ' ' + run.stderr.text).trim()
      const offline = detail.indexOf('refused') !== -1 || detail.indexOf('Could not connect') !== -1 || detail.indexOf('Failed to connect') !== -1
      return {
        ok: false,
        stage: 'synthesize',
        message: offline
          ? 'TTS 服务未响应（' + ttsUrl + '）。可在设置页「语音服务」处启动，或手动执行：cd ' + s.workdir + ' && ' + s.condaEnv + ' ' + s.launchArgs
          : '合成失败（exit=' + run.exitCode + (run.timedOut ? '，超时' : '') + '）：' + detail.slice(0, 300)
      }
    }
    return { ok: true, stage: 'synthesize', wav: wavPath, bytes: Number(run.stdout.text.trim() || 0) }
  }

  async function play(wavPath, device) {
    // device: exact PipeWire sink name ('' = system default sink).
    // paplay --device cannot fall back to ffplay (ffplay has no sink option),
    // so with an explicit device a failure is a real error.
    const command = device !== ''
      ? "paplay --device '" + device + "' \"$GSV_WAV\" 2>/dev/null"
      : 'paplay "$GSV_WAV" 2>/dev/null || ffplay -nodisp -autoexit -loglevel error "$GSV_WAV"'
    const spec = shell.resolve({
      command: command,
      workdir: CFG.repo,
      timeoutMs: 180000,
      env: { GSV_WAV: wavPath },
      sandboxPolicy: writePolicy(undefined)
    })
    const run = await shell.run(spec)
    if (run.exitCode !== 0 || run.timedOut || run.aborted) {
      const hint = device !== '' ? '（检查输出设备是否仍可用：设置页「刷新」）' : ''
      return { ok: false, message: '播放失败（exit=' + run.exitCode + '）' + hint + '：' + (run.stderr.text.trim().slice(0, 200) || '无错误输出') }
    }
    return { ok: true }
  }

  // Shared failure mapper for a shell.run result: detects a TTS service that is
  // offline from the curl error text and otherwise reports the exit detail.
  function runError(run, ttsUrl, s, stage, failLabel) {
    const detail = (run.stdout.text + ' ' + run.stderr.text).trim()
    const offline = detail.indexOf('refused') !== -1 || detail.indexOf('Could not connect') !== -1 || detail.indexOf('Failed to connect') !== -1
    return {
      ok: false,
      stage: stage,
      message: offline
        ? 'TTS 服务未响应（' + ttsUrl + '）。可在设置页「语音服务」处启动，或手动执行：cd ' + s.workdir + ' && ' + s.condaEnv + ' ' + s.launchArgs
        : failLabel + '（exit=' + run.exitCode + (run.timedOut ? '，超时' : '') + '）：' + detail.slice(0, 300)
    }
  }

  // Parallel playback: all sentences are synthesized CONCURRENTLY (background
  // jobs), each loudness-normalized, then played back sequentially in order.
  // Sentence i is played the moment its own synthesis job completes, so the
  // first word is heard after only the FIRST sentence is synthesized (not after
  // all of them). Fixed gaps are inserted between playbacks; the lead-in
  // silence is a sleep before the first playback.
  async function speakParallel(text, settings, voice, device) {
    const s = settings.service
    const ttsUrl = voiceTtsUrl(settings, voice)
    counter += 1
    const stamp = Date.now() + '-' + counter
    const gapMs = Number.isInteger(settings.sentenceGapMs) ? settings.sentenceGapMs : 0
    const n = await writeSegs(text, settings, voice, stamp, gapMs, false)
    const playLine = device !== ''
      ? '  paplay --device \'' + device + '\' "$GSV_TMP/norm-$GSV_STAMP-$i.wav" 2>/dev/null'
      : '  paplay "$GSV_TMP/norm-$GSV_STAMP-$i.wav" 2>/dev/null || ffplay -nodisp -autoexit -loglevel error "$GSV_TMP/norm-$GSV_STAMP-$i.wav"'
    const command = [
      'set -e',
      'mkdir -p "$GSV_TMP"',
      'declare -a BG',
      'i=0',
      'while [ $i -lt $GSV_N ]; do',
      '  (',
      '    code=$(curl -sS -m 100 -o "$GSV_TMP/raw-$GSV_STAMP-$i.wav" -w "%{http_code}" -X POST "$GSV_URL" -H "Content-Type: application/json" --data-binary @"$GSV_TMP/seg-$GSV_STAMP-$i.json" 2>"$GSV_TMP/curlerr-$GSV_STAMP-$i" || echo ERR)',
      '    if [ "$code" != "200" ]; then printf "TTS_HTTP_%s segment %s: " "$code" "$i" > "$GSV_TMP/fail-$GSV_STAMP-$i"; head -c 500 "$GSV_TMP/raw-$GSV_STAMP-$i.wav" >> "$GSV_TMP/fail-$GSV_STAMP-$i" 2>/dev/null; exit 1; fi',
      '    test -s "$GSV_TMP/raw-$GSV_STAMP-$i.wav"',
      '    ffmpeg -v error -y -i "$GSV_TMP/raw-$GSV_STAMP-$i.wav" -af "loudnorm=I=-16:TP=-1.5:LRA=11" "$GSV_TMP/norm-$GSV_STAMP-$i.wav"',
      '  ) &',
      '  BG[$i]=$!',
      '  i=$((i+1))',
      'done',
      'i=0',
      'while [ $i -lt $GSV_N ]; do',
      '  if ! wait "${BG[$i]}"; then printf "segment %s failed: " "$i"; cat "$GSV_TMP/fail-$GSV_STAMP-$i" 2>/dev/null; echo; cat "$GSV_TMP/curlerr-$GSV_STAMP-$i" 2>/dev/null; exit 1; fi',
      '  if [ $i -eq 0 ]; then sleep "$GSV_LEAD_S"; fi',
      playLine,
      '  if [ $i -lt $((GSV_N-1)) ]; then sleep "$GSV_GAP_S"; fi',
      '  i=$((i+1))',
      'done',
      'wait',
      'rm -f "$GSV_TMP"/raw-$GSV_STAMP-*.wav "$GSV_TMP"/norm-$GSV_STAMP-*.wav "$GSV_TMP"/seg-$GSV_STAMP-*.json "$GSV_TMP"/fail-$GSV_STAMP-* "$GSV_TMP"/curlerr-$GSV_STAMP-*'
    ].join('\n')
    const spec = shell.resolve({
      command: command,
      workdir: s.workdir,
      timeoutMs: 180000,
      env: { GSV_TMP: TMP_DIR, GSV_URL: ttsUrl, GSV_N: String(n), GSV_STAMP: stamp, GSV_GAP_S: (gapMs / 1000).toFixed(2), GSV_LEAD_S: (LEAD_IN_MS / 1000).toFixed(2) },
      sandboxPolicy: writePolicy(settings.voicesDir)
    })
    const run = await shell.run(spec)
    if (run.exitCode !== 0 || run.timedOut || run.aborted) {
      return runError(run, ttsUrl, s, 'synthesize', '并行播报失败')
    }
    return { ok: true, stage: 'done' }
  }

  // Streaming playback: each sentence requests GPT-SoVITS streaming_mode so the
  // response is a wav header followed by raw PCM chunks. Each sentence is piped
  // curl -> ffmpeg (demux + loudnorm + resample to a fixed rate) -> paplay --raw,
  // so audio is heard the moment the first chunk arrives (before the sentence is
  // fully synthesized). Sentences are played sequentially with fixed gaps.
  async function speakStreaming(text, settings, voice, device) {
    const s = settings.service
    const ttsUrl = voiceTtsUrl(settings, voice)
    const status = await serviceStatus(settings, voiceDocsUrl(settings, voice))
    if (!status.online) {
      return {
        ok: false,
        stage: 'service',
        message: 'TTS 服务未响应（' + ttsUrl + '）。可在设置页「语音服务」处启动，或手动执行：cd ' + s.workdir + ' && ' + s.condaEnv + ' ' + s.launchArgs
      }
    }
    counter += 1
    const stamp = Date.now() + '-' + counter
    const gapMs = Number.isInteger(settings.sentenceGapMs) ? settings.sentenceGapMs : 0
    const n = await writeSegs(text, settings, voice, stamp, gapMs, true)
    const rawPlay = 'paplay --raw --format s16le --rate ' + STREAM_PLAY_RATE + ' --channels 1' + (device !== '' ? ' --device \'' + device + '\'' : '') + ' 2>/dev/null'
    const command = [
      'set -e',
      'mkdir -p "$GSV_TMP"',
      'i=0',
      'while [ $i -lt $GSV_N ]; do',
      '  if [ $i -eq 0 ]; then sleep "$GSV_LEAD_S"; fi',
      '  curl -sS -m 100 -X POST "$GSV_URL" -H "Content-Type: application/json" --data-binary @"$GSV_TMP/seg-$GSV_STAMP-$i.json" 2>"$GSV_TMP/curlerr-$GSV_STAMP-$i" |',
      '  ffmpeg -v error -i pipe:0 -af "loudnorm=I=-16:TP=-1.5:LRA=11" -f s16le -ar ' + STREAM_PLAY_RATE + ' -ac 1 pipe:1 |',
      '  ' + rawPlay,
      '  if [ $i -lt $((GSV_N-1)) ]; then sleep "$GSV_GAP_S"; fi',
      '  i=$((i+1))',
      'done',
      'rm -f "$GSV_TMP"/seg-$GSV_STAMP-*.json "$GSV_TMP"/curlerr-$GSV_STAMP-*'
    ].join('\n')
    const spec = shell.resolve({
      command: command,
      workdir: s.workdir,
      timeoutMs: 180000,
      env: { GSV_TMP: TMP_DIR, GSV_URL: ttsUrl, GSV_N: String(n), GSV_STAMP: stamp, GSV_GAP_S: (gapMs / 1000).toFixed(2), GSV_LEAD_S: (LEAD_IN_MS / 1000).toFixed(2) },
      sandboxPolicy: writePolicy(settings.voicesDir)
    })
    const run = await shell.run(spec)
    if (run.exitCode !== 0 || run.timedOut || run.aborted) {
      return runError(run, ttsUrl, s, 'stream', '流式播报失败')
    }
    return { ok: true, stage: 'done' }
  }

  // Emotion reference: an optional `emotion` arg remaps the call to the
  // dedicated ref voice from settings.emotionRefs (calm/unspecified or an
  // unmapped/missing ref falls through to the default voiceId).
  async function speak(text, voiceIdOverride, emotion) {
    const settings = await loadSettings()
    const device = settings.outputDevice
    const where = device !== '' ? '指定音频设备' : '系统默认音频设备'
    let emotionUsed = ''
    if (typeof emotion === 'string' && emotion !== '') {
      const mapped = (settings.emotionRefs || {})[emotion]
      if (typeof mapped === 'string' && mapped !== '' && (await resolveVoice(settings, mapped)) !== null) {
        voiceIdOverride = mapped
        emotionUsed = emotion
      }
    }
    const voiceId = voiceIdOverride !== undefined && voiceIdOverride !== '' ? voiceIdOverride : settings.voiceId
    const emoNote = emotionUsed !== '' ? '，情绪 ' + emotionUsed : ''
    const mode = settings.playbackMode
    if (mode === 'serial') {
      const synth = await synthesize(text, settings, voiceIdOverride)
      if (!synth.ok) return synth
      const played = await play(synth.wav, device)
      if (!played.ok) return { ok: false, stage: 'play', message: played.message }
      return { ok: true, stage: 'done', voiceId: voiceId, message: '已用音色 ' + voiceId + ' 合成（响度归一化' + emoNote + '）并通过' + where + '播报（' + synth.bytes + ' 字节音频）。' }
    }
    const voice = await resolveVoice(settings, voiceIdOverride)
    if (voice === null) {
      return { ok: false, stage: 'voice', message: '当前选择的音色不存在：' + (voiceIdOverride || settings.voiceId) + '（请在设置页选择有效音色）' }
    }
    const result = mode === 'streaming'
      ? await speakStreaming(text, settings, voice, device)
      : await speakParallel(text, settings, voice, device)
    if (!result.ok) return result
    return { ok: true, stage: 'done', voiceId: voiceId, message: '已用音色 ' + voiceId + ' 合成（响度归一化，' + (mode === 'streaming' ? '流式' : '并行') + emoNote + '）并通过' + where + '播报。' }
  }

  // List audio sinks (exact PipeWire names for `paplay --device`, plus the
  // human-friendly Description for the settings dropdown).
  async function listSinks() {
    try {
      const spec = shell.resolve({
        command: 'LANG=C pactl list sinks 2>/dev/null | sed -n "/^Source #/q;p"',
        workdir: CFG.repo,
        timeoutMs: 10000,
        sandboxPolicy: { mode: 'read-only', workspaceRoot: '/' }
      })
      const run = await shell.run(spec)
      if (run.exitCode !== 0) return []
      const sinks = []
      let current = null
      for (const line of run.stdout.text.split('\n')) {
        if (/^Sink #\d+/.test(line)) {
          current = { id: '', label: '', state: '' }
          sinks.push(current)
          continue
        }
        if (current === null) continue
        let m = /^\s*Name: (.+)$/.exec(line)
        if (m !== null) { current.id = m[1].trim(); continue }
        m = /^\s*Description: (.+)$/.exec(line)
        if (m !== null) { current.label = m[1].trim(); continue }
        m = /^\s*State: (.+)$/.exec(line)
        if (m !== null) { current.state = m[1].trim(); continue }
      }
      return sinks.filter((s) => s.id !== '')
    } catch (err) {
      return []
    }
  }

  // ── model tool + prompt policy (re-mountable on settings change) ────────

  let currentTool = null
  let promptDisposer = null
  let effectDisposed = false

  function mountTool() {
    const settings = loadSettingsSync()
    const tool = {
      name: 'voice_report',
      description: '播报任务汇报：把一段简短的汇报文字合成语音，从本机默认音频设备播放，提醒用户任务已完成。当前播报角色设定：'
        + characterTextOf(settings)
        + '。请以该角色的身份、语气和说话方式撰写 text（2~4 句纯口语，无 markdown、无特殊符号）。'
        + '可选 emotion 参数为播报附加情绪韵律（同一音色、不同情绪的参考音频），按汇报内容的情绪选取，拿不准就不传。任务完成后调用一次本工具。',
      parameters: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description: '要播报的简短汇报内容（2~4 句，按当前角色设定口吻撰写）。'
          },
          emotion: {
            type: 'string',
            description: '情绪参考（可选）：caring 劝慰安抚 / playful 俏皮调侃 / confident 自信得意。按汇报内容选最贴切的一种；中性或拿不准不传（默认平静）。'
          }
        },
        required: ['text']
      },
      output: {
        schema: {
          type: 'object',
          properties: { ok: { type: 'boolean' }, message: { type: 'string' } },
          additionalProperties: true
        },
        render(_args, value) {
          const v = value === null || typeof value !== 'object' ? {} : value
          return [{
            type: 'text',
            text: (v.ok === true ? '已播报' : '播报失败') + '：' + String(v.message === undefined ? '' : v.message)
          }]
        }
      },
      async execute(args) {
        const text = (typeof args.text === 'string' ? args.text : '').trim()
        if (text.length === 0) return { ok: false, message: 'text 不能为空' }
        if (text.length > 300) return { ok: false, message: 'text 过长（上限 300 字），请精简汇报内容' }
        const emotion = typeof args.emotion === 'string' ? args.emotion.trim() : ''
        return await speak(text, undefined, emotion)
      }
    }
    if (currentTool !== null) {
      currentTool.dispose()
      currentTool = null
    }
    if (effectDisposed) return
    currentTool = { dispose: ctx.tools.register(tool) }
  }

  // Synchronous settings read for the tool description (file is tiny; the
  // async loadSettings is used on every real call).
  let cachedSettingsSync = null
  function loadSettingsSync() {
    if (cachedSettingsSync !== null) return cachedSettingsSync
    let parsed = null
    try {
      const { readFileSync } = require('node:fs')
      parsed = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'))
    } catch (err) {
      // defaults
    }
    cachedSettingsSync = normalizeSettings(parsed)
    return cachedSettingsSync
  }

  function refreshSettingsCache() {
    cachedSettingsSync = null
  }

  function mountPrompt() {
    const settings = loadSettingsSync()
    if (promptDisposer !== null) {
      promptDisposer()
      promptDisposer = null
    }
    const policyText = (settings.notifyPolicy || '').trim()
    if (policyText === '') return
    if (effectDisposed) return
    promptDisposer = ctx.systemPrompt.context({
      name: 'voice-report:policy',
      order: 115,
      text: policyText
    })
  }

  ctx.effect(() => {
    effectDisposed = false
    mountTool()
    mountPrompt()
    return () => {
      effectDisposed = true
      if (currentTool !== null) {
        currentTool.dispose()
        currentTool = null
      }
      if (promptDisposer !== null) {
        promptDisposer()
        promptDisposer = null
      }
    }
  }, 'tts-voice-report: voice_report tool + broadcast policy')

  // ── RPC handlers (served under /tts/api in web profiles) ────────────────

  const handlers = {
    async getSettings() {
      const settings = await loadSettings()
      const voices = await listVoices(settings.voicesDir)
      const status = await serviceStatus(settings)
      return {
        voiceId: settings.voiceId,
        characters: settings.characters,
        characterId: settings.characterId,
        character: settings.character,
        defaultCharacter: DEFAULT_CHARACTER,
        notifyPolicy: settings.notifyPolicy,
        defaultNotifyPolicy: DEFAULT_NOTIFY_POLICY,
        voicesDir: settings.voicesDir,
        outputDevice: settings.outputDevice,
        sentenceGapMs: settings.sentenceGapMs,
        defaultSentenceGapMs: DEFAULT_SENTENCE_GAP_MS,
        playbackMode: settings.playbackMode,
        defaultPlaybackMode: DEFAULT_PLAYBACK_MODE,
        activeModel: settings.activeModel,
        models: Object.keys(MODELS).reduce((acc, id) => { acc[id] = { label: MODELS[id].label }; return acc }, {}),
        emotionRefs: settings.emotionRefs,
        emotions: EMOTIONS,
        sinks: await listSinks(),
        service: settings.service,
        voices: voices,
        serviceOnline: status.online
      }
    },

    // Check service health with explicit user feedback: pid + real health code.
    async checkService() {
      const settings = await loadSettings()
      const s = settings.service
      let pid = ''
      try { pid = (await fs.readText(await fs.resolve(PID_FILE))).trim() } catch (err) { pid = '' }
      const status = await serviceStatus(settings)
      if (!status.online) {
        const detail = pid !== '' && (await pidAlive(pid)) ? '（pid ' + pid + ' 还活着但端口 ' + s.port + ' 无响应，可能正在加载模型或已卡死）' : ''
        return { ok: true, online: false, pid: pid, message: '服务未运行（' + s.host + ':' + s.port + ' 无响应）' + detail }
      }
      let pidText = 'pid 未知'
      if (pid !== '' && /^\d+$/.test(pid)) {
        pidText = (await pidAlive(pid)) ? 'pid ' + pid : 'pid ' + pid + '（已失效，端口被其他进程占用？）'
      }
      return { ok: true, online: true, pid: pid, message: '服务运行中（' + pidText + '，health ' + status.code + '）' }
    },

    // Switch the resident TTS model: hot-swap weights on the running service,
    // or just persist the choice when the service is down (applied at start).
    async switchModel(args) {
      const a = args !== null && typeof args === 'object' ? args : {}
      const id = typeof a.model === 'string' ? a.model : ''
      if (MODELS[id] === undefined) return { ok: false, message: '未知模型：' + id + '（可选：' + Object.keys(MODELS).join(' / ') + '）' }
      const settings = await loadSettings()
      if (settings.activeModel === id) {
        return { ok: true, switched: false, activeModel: id, message: '当前已是「' + MODELS[id].label + '」，无需切换。' }
      }
      const status = await serviceStatus(settings)
      if (status.online) {
        const gpt = await apiGet(settings, '/set_gpt_weights?weights_path=' + encodeURIComponent(MODELS[id].gpt))
        if (gpt.code !== '200') {
          return { ok: false, activeModel: settings.activeModel, message: 'GPT 权重切换失败（HTTP ' + gpt.code + '）：' + gpt.body }
        }
        const sov = await apiGet(settings, '/set_sovits_weights?weights_path=' + encodeURIComponent(MODELS[id].sovits))
        if (sov.code !== '200') {
          return { ok: false, activeModel: settings.activeModel, message: 'SoVITS 权重切换失败（HTTP ' + sov.code + '）：' + sov.body + '（GPT 已切、SoVITS 未切，建议重切回原模型）' }
        }
      }
      const next = Object.assign({}, settings, { activeModel: id })
      await persistSettings(next)
      return {
        ok: true,
        switched: status.online,
        activeModel: id,
        message: status.online
          ? '已切换到「' + MODELS[id].label + '」（运行中服务已热替换权重，立即生效，无额外显存占用）。'
          : '已设定为「' + MODELS[id].label + '」。服务未运行，下次「启动服务」将加载该模型。'
      }
    },

    async saveSettings(args) {
      const a = args !== null && typeof args === 'object' ? args : {}
      const current = await loadSettings()
      const next = {
        voiceId: current.voiceId,
        characters: current.characters.map((c) => ({ id: c.id, text: c.text })),
        characterId: current.characterId,
        character: current.character,
        notifyPolicy: current.notifyPolicy,
        voicesDir: current.voicesDir,
        outputDevice: current.outputDevice,
        sentenceGapMs: current.sentenceGapMs,
        playbackMode: current.playbackMode,
        activeModel: current.activeModel,
        emotionRefs: current.emotionRefs,
        service: {
          host: current.service.host,
          port: current.service.port,
          condaEnv: current.service.condaEnv,
          launchArgs: current.service.launchArgs,
          workdir: current.service.workdir
        }
      }
      if (typeof a.voiceId === 'string' && a.voiceId.length > 0) next.voiceId = a.voiceId
      if (typeof a.notifyPolicy === 'string') next.notifyPolicy = a.notifyPolicy
      if (typeof a.voicesDir === 'string' && a.voicesDir.length > 0) next.voicesDir = a.voicesDir
      if (typeof a.outputDevice === 'string') next.outputDevice = a.outputDevice
      const gapArg = Number(a.sentenceGapMs)
      if (a.sentenceGapMs !== undefined && a.sentenceGapMs !== '' && Number.isInteger(gapArg) && gapArg >= 0 && gapArg <= 3000) next.sentenceGapMs = gapArg
      if (PLAYBACK_MODES.indexOf(a.playbackMode) !== -1) next.playbackMode = a.playbackMode
      if (typeof a.activeModel === 'string' && MODELS[a.activeModel] !== undefined) next.activeModel = a.activeModel
      if (a.emotionRefs !== null && typeof a.emotionRefs === 'object' && !Array.isArray(a.emotionRefs)) {
        for (const k of Object.keys(a.emotionRefs)) {
          if (typeof a.emotionRefs[k] === 'string' && a.emotionRefs[k].length > 0) next.emotionRefs[k] = a.emotionRefs[k]
        }
      }
      if (a.service !== null && typeof a.service === 'object') {
        if (typeof a.service.host === 'string' && a.service.host.length > 0) next.service.host = a.service.host
        const port = Number(a.service.port)
        if (Number.isInteger(port) && port > 0 && port < 65536) next.service.port = port
        if (typeof a.service.condaEnv === 'string' && a.service.condaEnv.length > 0) next.service.condaEnv = a.service.condaEnv
        if (typeof a.service.launchArgs === 'string' && a.service.launchArgs.length > 0) next.service.launchArgs = a.service.launchArgs
        if (typeof a.service.workdir === 'string' && a.service.workdir.length > 0) next.service.workdir = a.service.workdir
      }
      // personas: v2 `characters` array wins; legacy single `character`
      // string updates the currently selected persona only
      let personasChanged = false
      if (Array.isArray(a.characters)) {
        next.characters = normalizeCharacters(a.characters, DEFAULT_CHARACTER)
        personasChanged = JSON.stringify(next.characters) !== JSON.stringify(current.characters)
      } else if (typeof a.character === 'string') {
        next.characters = current.characters.map((c) => (c.id === current.characterId ? { id: c.id, text: a.character } : { id: c.id, text: c.text }))
        personasChanged = JSON.stringify(next.characters) !== JSON.stringify(current.characters)
      }
      if (typeof a.characterId === 'string' && a.characterId !== '') {
        const cid = a.characterId.trim()
        if (!next.characters.some((c) => c.id === cid)) {
          return { ok: false, message: '未知的人设 ID：' + cid }
        }
        next.characterId = cid
      }
      if (!next.characters.some((c) => c.id === next.characterId)) {
        next.characterId = next.characters[0].id
      }
      next.character = characterTextOf(next)
      const voice = await resolveVoice({ voicesDir: next.voicesDir, voiceId: next.voiceId }, next.voiceId)
      if (voice === null) return { ok: false, message: '音色不存在：' + next.voiceId }
      await persistSettings(next)
      refreshSettingsCache()
      const characterChanged = personasChanged || next.characterId !== current.characterId || next.character !== current.character
      const policyChanged = next.notifyPolicy !== current.notifyPolicy
      if (characterChanged) mountTool()
      if (policyChanged) mountPrompt()
      return { ok: true, settings: next, characters: next.characters, characterId: next.characterId, toolDescriptionChanged: characterChanged, promptInjectionChanged: policyChanged }
    },

    async startService() {
      const settings = await loadSettings()
      const status = await serviceStatus(settings)
      if (status.online) {
        return { ok: true, alreadyRunning: true, message: '服务已在运行（' + settings.service.host + ':' + settings.service.port + '），无需重复启动。' }
      }
      const s = settings.service
      // Launch config follows the active model: rewrite `-a/-p/-c` so the
      // service boots with the configured host/port and exactly one model.
      const model = MODELS[settings.activeModel] || MODELS[DEFAULT_MODEL]
      const launchArgs = s.launchArgs
        .replace(/-a\s+\S+/, '-a ' + s.host)
        .replace(/-p\s+\S+/, '-p ' + s.port)
        .replace(/-c\s+\S+/, '-c ' + model.config)
      // The TTS service is a long-lived GPU daemon: it needs /dev/nvidia*
      // (bwrap's minimal --dev /dev lacks them, breaking CUDA) and writable
      // miniconda __pycache__ (numba JIT cache; bwrap ro-binds / read-only).
      // So launch it WITHOUT the bwrap sandbox (danger-full-access), matching
      // how the service historically ran as an unsandboxed background job.
      // stopService needs danger-full-access too: bwrap's --unshare-pid hides
      // host processes from kill(2), so a sandboxed stop could never signal
      // the service. The one-shot synthesize/play commands stay workspace-write.
      // Pin the launch config's custom weight paths to the selected model:
      // hot-swaps rewrite whatever yaml the service has loaded, so the file
      // on disk may not match the model label — rewrite it before launch so
      // startup is deterministic.
      const command = [
        'set -e',
        'mkdir -p "$GSV_TMP"',
        '"$GSV_PY" -c "import yaml,sys; p=sys.argv[1]; d=yaml.safe_load(open(p)); d[\'custom\'][\'t2s_weights_path\']=sys.argv[2]; d[\'custom\'][\'vits_weights_path\']=sys.argv[3]; d[\'custom\'][\'version\']=sys.argv[4]; yaml.safe_dump(d, open(p, \'w\'), allow_unicode=True, sort_keys=False)" "$GSV_CFG" "$GSV_GPT" "$GSV_SOV" "$GSV_VER"',
        'nohup "$GSV_PY" $GSV_ARGS > "$GSV_LOG" 2>&1 &',
        'echo $! > "$GSV_PID"',
        'cat "$GSV_PID"'
      ].join('\n')
      const spec = shell.resolve({
        command: command,
        workdir: s.workdir,
        timeoutMs: 20000,
        env: { GSV_TMP: TMP_DIR, GSV_PID: PID_FILE, GSV_LOG: LOG_FILE, GSV_PY: s.condaEnv, GSV_ARGS: launchArgs, GSV_CFG: model.config, GSV_GPT: model.gpt, GSV_SOV: model.sovits, GSV_VER: model.version },
        sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: '/' }
      })
      const run = await shell.run(spec)
      const pid = run.stdout.text.trim()
      if (run.exitCode !== 0) {
        return { ok: false, message: '启动命令执行失败（exit=' + run.exitCode + '）：' + (run.stderr.text.trim().slice(0, 200) || '') }
      }
      return { ok: true, pid: pid, message: '启动指令已发出（pid ' + pid + '，模型：' + model.label + '）。加载模型约需 30~60 秒，请稍后点「检查状态」确认。日志：' + LOG_FILE }
    },

    async stopService() {
      const settings = await loadSettings()
      const s = settings.service
      let pid = ''
      try {
        pid = (await fs.readText(await fs.resolve(PID_FILE))).trim()
      } catch (err) {
        pid = ''
      }
      // Runs WITHOUT the bwrap sandbox (danger-full-access), like startService:
      // bwrap's --unshare-pid puts the sandbox in a fresh PID namespace, where
      // kill(2) cannot see the host service process — the old workspace-write
      // stop deleted the pid file and reported success while the service (and
      // its VRAM) kept running. The pid file locates the instance this page
      // launched; pgrep -f locates the same service started elsewhere (manual
      // nohup, another terminal). TERM first, KILL after 5 s if it lingers;
      // the port is re-checked and survivors are reported, not waved through.
      const command = [
        'CANDS=""; if [ -n "$GSV_PID" ]; then CANDS="$GSV_PID"; fi',
        'EXTRA=$(pgrep -f "api_v2[.]py -a $GSV_HOST -p $GSV_PORT" 2>/dev/null || true)',
        'ALL=$(printf "%s\\n%s\\n" "$CANDS" "$EXTRA" | tr \' \' \'\\n\' | grep -E \'^[0-9]+$\' | sort -un)',
        'if [ -z "$ALL" ]; then echo "GONE"; exit 0; fi',
        'for p in $ALL; do kill "$p" 2>/dev/null || true; done',
        'i=0',
        'while [ $i -lt 10 ]; do',
        '  A=""; for p in $ALL; do if kill -0 "$p" 2>/dev/null; then A="$A $p"; fi; done',
        '  if [ -z "$A" ]; then break; fi',
        '  i=$((i+1)); sleep 0.5',
        'done',
        'for p in $ALL; do if kill -0 "$p" 2>/dev/null; then kill -9 "$p" 2>/dev/null || true; fi; done',
        'sleep 0.5',
        'S=""; for p in $ALL; do if kill -0 "$p" 2>/dev/null; then S="$S $p"; fi; done',
        'rm -f "$GSV_PID"',
        'if [ -n "$S" ]; then echo "SURVIVED:$S"; else echo "KILLED:$ALL"; fi'
      ].join('\n')
      const spec = shell.resolve({
        command: command,
        workdir: s.workdir,
        timeoutMs: 20000,
        env: { GSV_PID: pid, GSV_HOST: s.host, GSV_PORT: String(s.port) },
        sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: '/' }
      })
      const run = await shell.run(spec)
      if (run.exitCode !== 0) {
        return { ok: false, message: '停止命令执行失败（exit=' + run.exitCode + '）：' + (run.stderr.text.trim().slice(0, 200) || '') }
      }
      const out = run.stdout.text.trim()
      const online = (await serviceStatus(settings)).online
      if (out.indexOf('SURVIVED:') === 0) {
        const survivors = out.slice('SURVIVED:'.length).replace(/\s+/g, ' ').trim()
        return { ok: false, message: '已发送 TERM/KILL，但进程仍未退出（pid ' + survivors + '）。可手动检查：ps -fp ' + survivors }
      }
      const killed = out.indexOf('KILLED:') === 0 ? out.slice('KILLED:'.length).replace(/\s+/g, ' ').trim() : ''
      if (killed === '') {
        if (online) {
          return { ok: false, message: 'pid 记录与进程名（api_v2.py -a ' + s.host + ' -p ' + s.port + '）都未匹配到进程，但端口 ' + s.host + ':' + s.port + ' 仍在线——服务可能以其他参数启动，可用 pgrep -af api_v2.py 手动检查。' }
        }
        return { ok: true, message: '没有发现 TTS 服务进程，端口 ' + s.host + ':' + s.port + ' 已无响应。' }
      }
      if (online) {
        return { ok: true, message: '已停止 pid ' + killed + '，但端口 ' + s.host + ':' + s.port + ' 仍在线（可能有另一个实例，pgrep -af api_v2.py 可查看）。' }
      }
      return { ok: true, message: '已停止 pid ' + killed + '，端口 ' + s.host + ':' + s.port + ' 已释放，显存应已回收。' }
    },

    async deleteVoice(args) {
      const id = args !== null && typeof args.voiceId === 'string' ? args.voiceId : ''
      if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(id)) return { ok: false, message: '无效的音色名：' + id }
      const settings = await loadSettings()
      const spec = shell.resolve({
        command: 'rm -f "$GSV_DIR/$GSV_ID.wav" "$GSV_DIR/$GSV_ID.txt"; echo deleted',
        workdir: settings.service.workdir,
        timeoutMs: 10000,
        env: { GSV_DIR: settings.voicesDir, GSV_ID: id },
        sandboxPolicy: writePolicy(settings.voicesDir)
      })
      const run = await shell.run(spec)
      if (run.exitCode !== 0) return { ok: false, message: '删除失败（exit=' + run.exitCode + '）' }
      return { ok: true, message: '已删除音色 ' + id }
    },

    async testVoice(args) {
      const a = args !== null && typeof args === 'object' ? args : {}
      const text = typeof a.text === 'string' && a.text.trim() !== ''
        ? a.text.trim()
        : '你好，这是播报试听。如果听到这句话，说明语音播报服务工作正常。'
      const voiceId = typeof a.voiceId === 'string' && a.voiceId.trim() !== '' ? a.voiceId.trim() : undefined
      const emotion = typeof a.emotion === 'string' && a.emotion.trim() !== '' ? a.emotion.trim() : ''
      const settings = await loadSettings()
      const effective = voiceId !== undefined ? voiceId : settings.voiceId
      const voice = await resolveVoice(settings, effective)
      if (voice === null) {
        return { ok: false, stage: 'voice', message: '试听失败：voices/ 目录里找不到音色 ' + effective + '（选择后先点「保存」，或确认文件存在）' }
      }
      return await speak(text, effective, emotion)
    }
  }

  // ── web route (webServer is a hard dependency: this bundle mounts in
  //    profiles that run the web surface) ─────────────────────────────────

  {
    const webServer = ctx.webServer
    const webRuntime = ctx.get('webRuntime')

    function trusted(req) {
      const host = req.headers.host
      if (typeof host !== 'string' || host === '') return false
      let hostUrl
      try { hostUrl = new URL('http://' + host) } catch (err) { return false }
      const loopback = hostUrl.hostname === '127.0.0.1' || hostUrl.hostname === 'localhost' || hostUrl.hostname === '::1'
      if (!loopback) {
        const trustedHosts = webRuntime !== undefined ? webRuntime.trustedHosts : undefined
        if (!Array.isArray(trustedHosts) || trustedHosts.indexOf(hostUrl.host) === -1) return false
      }
      if (req.headers['sec-fetch-site'] === 'cross-site') return false
      const origin = req.headers.origin
      if (origin !== undefined) {
        let originUrl
        try { originUrl = new URL(origin) } catch (err) { return false }
        return originUrl.host === hostUrl.host
      }
      return true
    }

    function sendJson(res, code, value) {
      const body = JSON.stringify(value)
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(body)
    }

    function readBody(req) {
      return new Promise((resolve, reject) => {
        const chunks = []
        let size = 0
        req.on('data', (chunk) => {
          size += chunk.length
          if (size > 1024 * 1024) {
            reject(new Error('body too large'))
            req.destroy()
            return
          }
          chunks.push(chunk)
        })
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        req.on('error', reject)
      })
    }

    ctx.effect(() => webServer.register({
      kind: 'prefix',
      path: '/tts/api',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'method not allowed' })
          return
        }
        if (!trusted(req)) {
          sendJson(res, 403, { ok: false, message: 'not trusted' })
          return
        }
        const pathname = (req.url || '').split('?')[0]
        const method = pathname.startsWith('/tts/api/') ? pathname.slice('/tts/api/'.length) : undefined
        const handler = method !== undefined ? handlers[method] : undefined
        if (handler === undefined) {
          sendJson(res, 404, { ok: false, message: 'unknown method: ' + method })
          return
        }
        let args
        try {
          const raw = await readBody(req)
          args = raw !== '' ? JSON.parse(raw) : undefined
        } catch (err) {
          sendJson(res, 400, { ok: false, message: 'invalid JSON body' })
          return
        }
        try {
          const result = await handler(args)
          sendJson(res, 200, result)
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          if (logger !== undefined) logger.error('[tts-voice-report] ' + method + ' failed: ' + message)
          sendJson(res, 500, { ok: false, message })
        }
      }
    }), 'tts-voice-report: /tts/api routes')
  }
}
