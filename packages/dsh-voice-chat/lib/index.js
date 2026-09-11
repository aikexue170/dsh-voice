/**
 * dsh-voice-chat — host half.
 *
 * Solidified hands-free voice-chat plugin (was dynamic plugin vchat-1,
 * package pkg-21):
 *  - voice pipeline: the browser pill captures audio (VAD or push-to-talk),
 *    POSTs a WAV as base64 to /voice/api/voice-submit; the host decodes it,
 *    resamples with ffmpeg to 16 kHz mono PCM, transcribes through the local
 *    Qwen3-ASR vllm service, and injects the text via `agent.followup` into
 *    the session synced by the client (voice-sync);
 *  - half-duplex mute tracking (voice_report tool/call → ttsActive) and
 *    agent-busy tracking, read by the pill through /voice/api/voice-state;
 *  - STT (vllm Qwen3-ASR) service manager for the settings page
 *    (start/stop/status, pid file /tmp/asr-server/vllm.pid);
 *  - diagnostic tools (voice_client_diag, vad_probe, agent_probe).
 *
 * Function plugin: named exports (name/inject/apply), no default export.
 * Plain ESM JavaScript — no build step; edit and restart to iterate.
 */

import { loadSttConfig } from './config.js'

export const name = 'voice-chat'

export const inject = ['shell', 'tools', 'webServer']

export function apply(ctx) {
  const shell = ctx.shell
  const agents = ctx.get('agents')
  if (agents === undefined) return

  // Static deployment configuration. Resolution order:
  // env vars (DSH_VOICE_STT_*) > package config.json > built-in defaults.
  // See config.example.json and docs/LOCALIZATION.md.
  const CFG = loadSttConfig()
  const ASR_MODEL = CFG.asrModel
  const TMP = CFG.tmpDir
  const WORKDIR = CFG.workdir
  const SETTINGS_FILE = CFG.settingsFile
  const ASR_DIR = CFG.stateDir
  const ASR_PID = ASR_DIR + '/vllm.pid'
  const ASR_LOG = ASR_DIR + '/vllm.log'

  const DEFAULT_SERVICE = {
    condaEnv: CFG.defaultService.condaEnv,
    modelPath: CFG.defaultService.modelPath,
    host: CFG.defaultService.host,
    port: CFG.defaultService.port,
    gpuMem: CFG.defaultService.gpuMem,
    maxModelLen: CFG.defaultService.maxModelLen,
    extraArgs: CFG.defaultService.extraArgs
  }

  // The transcription endpoint always follows the current service config, so
  // changing host/port in the settings page takes effect immediately.
  function asrUrl() {
    return 'http://' + config.service.host + ':' + config.service.port + CFG.asrPath
  }
  const config = { enabled: true, autoStart: true, mode: 'auto', service: Object.assign({}, DEFAULT_SERVICE) }

  let mySessionId = undefined

  function loadConfig() {
    try {
      const spec = shell.resolve({
        command: 'cat "' + SETTINGS_FILE + '" 2>/dev/null | base64 -w0',
        workdir: WORKDIR,
        timeoutMs: 5000,
        sandboxPolicy: { mode: 'read-only', workspaceRoot: '/' }
      })
      shell.run(spec).then(function (run) {
        const out = String(run.stdout.text || '').trim()
        if (out === '') return
        const json = Buffer.from(out, 'base64').toString('utf8')
        const parsed = JSON.parse(json)
        if (parsed !== null && typeof parsed === 'object') {
          if (parsed.enabled !== undefined) config.enabled = parsed.enabled !== false
          if (parsed.autoStart !== undefined) config.autoStart = parsed.autoStart !== false
          if (typeof parsed.mode === 'string') config.mode = parsed.mode
          if (config.mode !== 'push' && config.mode !== 'off' && config.mode !== 'auto') config.mode = config.enabled === false ? 'off' : 'auto'
          if (parsed.service !== null && typeof parsed.service === 'object') {
            const s = parsed.service
            for (const key of Object.keys(DEFAULT_SERVICE)) {
              if (typeof s[key] === 'string' && s[key].length > 0) config.service[key] = s[key]
            }
          }
        }
      }).catch(function () { /* 默认配置 */ })
    } catch (err) { /* 默认配置 */ }
  }

  function saveConfig() {
    const b64 = Buffer.from(JSON.stringify(config), 'utf8').toString('base64')
    try {
      const spec = shell.resolve({
        command: 'printf %s "$VC_CFG_B64" | base64 -d > "' + SETTINGS_FILE + '"',
        workdir: WORKDIR,
        timeoutMs: 6000,
        env: { VC_CFG_B64: b64 },
        sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: '/' }
      })
      shell.run(spec).catch(function () { /* 保存失败静默 */ })
    } catch (err) { /* 保存失败静默 */ }
  }

  loadConfig()

  let myAgent = undefined
  let lastToolAgent = undefined
  function pickAgentFromArgs(a, b) {
    if (a !== null && typeof a === 'object' && a.agent !== undefined && typeof a.agent === 'object') return a.agent
    if (b !== null && typeof b === 'object' && b.agent !== undefined && typeof b.agent === 'object') return b.agent
    return undefined
  }
  ctx.on('agent/created', (a, b) => {
    const agent = pickAgentFromArgs(a, b)
    if (agent !== undefined) myAgent = agent
  })
  ctx.on('agent/disposed', (a, b) => {
    const agent = pickAgentFromArgs(a, b)
    if (agent !== undefined && agent === myAgent) myAgent = undefined
  })
  function rootCount() {
    try {
      return agents.roots().length
    } catch (err) {
      return -1
    }
  }
  function resolveAgent() {
    if (mySessionId !== undefined) {
      try {
        const byId = agents.get(mySessionId)
        if (byId !== undefined) return byId
      } catch (err) { /* fall through */ }
    }
    if (lastToolAgent !== undefined) return lastToolAgent
    if (myAgent !== undefined) return myAgent
    try {
      const roots = agents.roots()
      if (roots.length === 1) return roots[0]
    } catch (err) { /* fall through */ }
    return undefined
  }
  function isCalibrated() {
    if (mySessionId !== undefined) {
      try {
        if (agents.get(mySessionId) !== undefined) return true
      } catch (err) { /* fall through */ }
    }
    if (lastToolAgent !== undefined || myAgent !== undefined) return true
    return rootCount() === 1
  }

  let ttsActive = false
  let ttsCallId = null
  let agentBusy = false
  let lastEvent = ''
  ctx.on('agent/status', (payload) => {
    if (payload !== null && typeof payload === 'object' && payload.status !== undefined) {
      agentBusy = payload.status === 'running'
    }
  })
  ctx.on('session/event', (session, event) => {
    if (event === null || typeof event !== 'object') return
    const type = String(event.type)
    const data = event.data
    lastEvent = type
    if (type === 'tool/call' && data !== null && typeof data === 'object' && data.name === 'voice_report') {
      ttsActive = true
      ttsCallId = data.callId !== undefined ? String(data.callId) : null
    } else if (type === 'tool/result' && data !== null && typeof data === 'object' && ttsActive === true && ttsCallId !== null) {
      // ToolResultMessage carries the callId under message.source.callId on
      // current dsh (data.callId belongs to tool/call); older builds exposed it
      // directly on the message, so both paths are accepted. Matching the wrong
      // path leaves the pill muted until turn/end.
      const msg = data.message
      const source = msg !== null && typeof msg === 'object' ? msg.source : undefined
      const fromSource = source !== null && typeof source === 'object' && source.callId !== undefined ? source.callId : undefined
      const fromMessage = msg !== null && typeof msg === 'object' && msg.callId !== undefined ? msg.callId : undefined
      const raw = fromSource !== undefined ? fromSource : fromMessage
      const rid = raw !== undefined ? String(raw) : null
      if (rid !== null && rid === ttsCallId) {
        ttsActive = false
        ttsCallId = null
      }
    } else if (type === 'turn/end' && ttsActive === true) {
      ttsActive = false
      ttsCallId = null
    }
  })

  const diagLog = []
  function pushDiag(entry) {
    diagLog.push(entry)
    if (diagLog.length > 30) diagLog.shift()
  }

  const vadLog = []
  function pushVad(entry) {
    vadLog.push(entry)
    if (vadLog.length > 20) vadLog.shift()
  }

  function captureToolAgent(exec) {
    if (exec !== null && typeof exec === 'object' && exec.agent !== undefined && typeof exec.agent === 'object') {
      lastToolAgent = exec.agent
    }
  }

  function runShell(command, stdinData, timeoutMs) {
    const spec = shell.resolve({
      command: command,
      workdir: WORKDIR,
      timeoutMs: timeoutMs,
      stdin: stdinData,
      sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: '/' }
    })
    return shell.run(spec)
  }

  function runEnvShell(command, env, timeoutMs, mode) {
    const spec = shell.resolve({
      command: command,
      workdir: WORKDIR,
      timeoutMs: timeoutMs,
      env: env,
      sandboxPolicy: { mode: mode, workspaceRoot: '/' }
    })
    return shell.run(spec)
  }

  // ── RPC handlers (served under /voice/api in web profiles) ──────────────
  // The package-private host.call RPC has no static-plugin equivalent; the
  // browser reaches every handler through this route (same-origin POST JSON).

  const handlers = {
    async 'client-diag'(args) {
      const e = args !== null && typeof args === 'object' ? args : {}
      pushDiag({ phase: String(e.phase || '?'), ts: Number(e.ts || 0), extra: e.extra === undefined ? null : e.extra })
      return { ok: true }
    },

    async 'voice-sync'(args) {
      const e = args !== null && typeof args === 'object' ? args : {}
      const sid = typeof e.sessionId === 'string' && e.sessionId.length > 0 ? e.sessionId : undefined
      if (sid !== undefined) {
        mySessionId = sid
        pushDiag({ phase: 'session-sync', ts: Date.now(), extra: { sessionId: sid } })
      }
      return { ok: true, sessionId: sid }
    },

    async 'vad-dump'(args) {
      const e = args !== null && typeof args === 'object' ? args : {}
      pushVad({
        rms: Number(e.rms || 0),
        thresh: Number(e.thresh || 0),
        noiseFloor: Number(e.noiseFloor || 0),
        muted: e.muted === true,
        busy: e.busy === true,
        capturing: e.capturing === true
      })
      return { ok: true }
    },

    async 'asr-service'(args) {
      const e = args !== null && typeof args === 'object' ? args : {}
      const method = String(e.method || '')

      async function check() {
        let code = '000'
        let pid = ''
        try {
          const run = await runEnvShell(
            'PID=$(cat "' + ASR_PID + '" 2>/dev/null | tr -d "[:space:]"); CODE=$(curl -s -m 5 -o /dev/null -w "%{http_code}" "http://' + config.service.host + ':' + config.service.port + '/health"); echo "VC_PID_$PID"; echo "VC_HTTP_$CODE"',
            {}, 10000, 'read-only'
          )
          const out = String(run.stdout.text || '')
          const pm = out.match(/VC_PID_([0-9]+)/)
          const cm = out.match(/VC_HTTP_([0-9]+)/)
          pid = pm !== null ? pm[1] : ''
          code = cm !== null ? cm[1] : '000'
        } catch (err) { /* 服务不可达 */ }
        const online = code === '200' && pid !== ''
        return { online: online, code: code, pid: pid }
      }

      if (method === 'status') {
        const st = await check()
        return { ok: true, online: st.online, message: st.online ? '服务运行中（pid ' + st.pid + '，health ' + st.code + '）' : '服务未运行（health ' + st.code + (st.pid !== '' ? '，pid ' + st.pid + ' 但已失联' : '') + '）' }
      }
      if (method === 'start') {
        const st = await check()
        if (st.online) return { ok: true, alreadyRunning: true, message: '服务已在运行（pid ' + st.pid + '），无需重复启动。' }
        const s = config.service
        const cmd = [
          'mkdir -p "' + ASR_DIR + '"',
          'nohup "' + s.condaEnv + '" serve "' + s.modelPath + '" --host ' + s.host + ' --port ' + s.port + ' --gpu-memory-utilization ' + s.gpuMem + ' --max-model-len ' + s.maxModelLen + ' ' + s.extraArgs + ' > "' + ASR_LOG + '" 2>&1 &',
          'echo $! > "' + ASR_PID + '"',
          'cat "' + ASR_PID + '"'
        ].join('\n')
        try {
          const run = await runEnvShell(cmd, {}, 20000, 'danger-full-access')
          const pid = String(run.stdout.text || '').trim()
          if (run.exitCode !== 0) {
            return { ok: false, message: '启动命令执行失败（exit=' + run.exitCode + '）：' + String(run.stderr.text || '').trim().slice(0, 200) }
          }
          pushDiag({ phase: 'asr-start', ts: Date.now(), extra: { pid: pid } })
          return { ok: true, pid: pid, message: '启动指令已发出（pid ' + pid + '）。加载模型约需 10~30 秒，请点「检查状态」确认。日志：' + ASR_LOG }
        } catch (err) {
          return { ok: false, message: '启动调用异常：' + String(err && err.message || err) }
        }
      }
      if (method === 'stop') {
        const cmd = [
          'PID=$(cat "' + ASR_PID + '" 2>/dev/null | tr -d "[:space:]")',
          'if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then kill "$PID" 2>/dev/null; for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done; kill -0 "$PID" 2>/dev/null && kill -9 "$PID" 2>/dev/null; fi',
          'rm -f "' + ASR_PID + '"',
          'pkill -f "[v]llm serve ' + config.service.modelPath + '" 2>/dev/null || true',
          'echo stopped'
        ].join('\n')
        try {
          await runEnvShell(cmd, {}, 20000, 'danger-full-access')
          const st = await check()
          pushDiag({ phase: 'asr-stop', ts: Date.now(), extra: { online: st.online } })
          return { ok: true, message: st.online ? '已发出停止指令，但服务仍在响应（health ' + st.code + '），请稍后再检查。' : '服务已停止。' }
        } catch (err) {
          return { ok: false, message: '停止调用异常：' + String(err && err.message || err) }
        }
      }
      return { ok: false, message: '未知方法：' + method }
    },

    async 'voice-config'(args) {
      const e = args !== null && typeof args === 'object' ? args : {}
      const method = String(e.method || '')
      if (method === 'get') {
        let online = false
        try {
          const run = await runEnvShell(
            'PID=$(cat "' + ASR_PID + '" 2>/dev/null | tr -d "[:space:]"); CODE=$(curl -s -m 5 -o /dev/null -w "%{http_code}" "http://' + config.service.host + ':' + config.service.port + '/health"); echo "VC_PID_$PID"; echo "VC_HTTP_$CODE"',
            {}, 10000, 'read-only'
          )
          const out = String(run.stdout.text || '')
          const pm = out.match(/VC_PID_([0-9]+)/)
          const cm = out.match(/VC_HTTP_([0-9]+)/)
          const pid = pm !== null ? pm[1] : ''
          const code = cm !== null ? cm[1] : '000'
          online = code === '200' && pid !== ''
        } catch (err) { /* 服务不可达 */ }
        return { ok: true, config: { enabled: config.enabled, autoStart: config.autoStart, mode: config.mode, service: config.service }, serviceOnline: online }
      }
      if (method === 'save') {
        const next = e.config !== null && typeof e.config === 'object' ? e.config : {}
        const wasMode = config.mode
        if (typeof next.mode === 'string' && (next.mode === 'off' || next.mode === 'auto' || next.mode === 'push')) {
          config.mode = next.mode
        }
        if (config.mode === 'off') { config.enabled = false; config.autoStart = false }
        else { config.enabled = true; config.autoStart = true }
        if (next.service !== null && typeof next.service === 'object') {
          for (const key of Object.keys(DEFAULT_SERVICE)) {
            if (typeof next.service[key] === 'string' && next.service[key].length > 0) config.service[key] = next.service[key]
          }
        }
        saveConfig()
        pushDiag({ phase: 'config-saved', ts: Date.now(), extra: { mode: config.mode, enabled: config.enabled } })
        return { ok: true, config: { enabled: config.enabled, autoStart: config.autoStart, mode: config.mode, service: config.service }, changed: wasMode !== config.mode }
      }
      return { ok: false, message: '未知方法：' + method }
    },

    async 'voice-submit'(args) {
      const b64 = args !== null && typeof args === 'object' && typeof args.b64 === 'string' ? args.b64 : ''
      if (b64.length === 0) return { ok: false, message: '没有收到音频' }
      if (config.enabled !== true) {
        return { ok: false, stage: 'config', message: '语音聊天已停用（设置→语音聊天 开启）' }
      }
      const stamp = Date.now()
      const inWav = TMP + '/in-' + stamp + '.wav'
      const asrWav = TMP + '/asr-' + stamp + '.wav'
      const outJson = TMP + '/out-' + stamp + '.json'
      const t0 = Date.now()
      const cmd = [
        'mkdir -p ' + TMP,
        'base64 -d > "' + inWav + '"',
        'test -s "' + inWav + '" || { echo VC_EMPTY_AUDIO; exit 1; }',
        'ffmpeg -v error -y -i "' + inWav + '" -ar 16000 -ac 1 -c:a pcm_s16le "' + asrWav + '"',
        'code=$(curl -s -m 120 -o "' + outJson + '" -w "%{http_code}" -F "file=@' + asrWav + '" -F "model=' + ASR_MODEL + '" "' + asrUrl() + '")',
        'echo "VC_HTTP_$code"',
        'cat "' + outJson + '"',
        'rm -f "' + inWav + '" "' + asrWav + '" "' + outJson + '"'
      ].join('\n')
      let run
      try {
        run = await runShell(cmd, b64, 150000)
      } catch (err) {
        return { ok: false, stage: 'asr', message: 'ASR 调用异常：' + String(err && err.message || err) }
      }
      const out = String(run.stdout.text || '').trim()
      if (out.indexOf('VC_EMPTY_AUDIO') !== -1) return { ok: false, stage: 'asr', message: '音频为空' }
      if (run.exitCode !== 0) {
        return { ok: false, stage: 'asr', message: 'ASR 失败 exit=' + run.exitCode + '：' + (String(run.stderr.text || '').trim().slice(0, 200) || out.slice(0, 200)) }
      }
      const brace = out.indexOf('{')
      if (brace === -1) return { ok: false, stage: 'asr', message: 'ASR 无 JSON 响应：' + out.slice(0, 200) }
      const httpCode = out.slice(0, brace).replace('VC_HTTP_', '').trim()
      let parsed = null
      try { parsed = JSON.parse(out.slice(brace)) } catch (err) {
        return { ok: false, stage: 'asr', message: 'ASR 响应解析失败（http ' + httpCode + '）：' + out.slice(brace, brace + 200) }
      }
      const text = String(parsed.text || '').trim()
      if (text === '') {
        return { ok: true, stage: 'asr', text: '', ms: Date.now() - t0, message: '未识别到有效内容（可能是噪声或过短）' }
      }
      const agent = resolveAgent()
      if (agent === undefined) {
        const rc = rootCount()
        const msg = rc > 1
          ? '识别成功（多个会话，agent 未校准），未注入：' + text.slice(0, 60)
          : '识别成功但未找到 agent，未注入：' + text.slice(0, 60)
        return { ok: true, stage: 'asr', text: text, ms: Date.now() - t0, message: msg }
      }
      const agentId = agent.id !== undefined ? String(agent.id) : '?'
      const id = 'voice-' + stamp + '-' + Math.random().toString(36).slice(2, 12)
      agent.followup({
        id: id,
        role: 'user',
        content: [{ type: 'text', text: '🎤 ' + text }],
        source: { kind: 'plugin', plugin: 'voice-chat' }
      })
      pushDiag({ phase: 'injected', ts: Date.now(), extra: { agentId: agentId, text: text.slice(0, 60) } })
      return { ok: true, stage: 'injected', text: text, ms: Date.now() - t0, agentId: agentId }
    },

    async 'voice-state'() {
      return { ttsActive: ttsActive, agentBusy: agentBusy, lastEvent: lastEvent, calibrated: isCalibrated() === true, enabled: config.enabled === true, autoStart: config.autoStart === true, mode: config.mode }
    },

    async 'asr-health'() {
      try {
        const spec = shell.resolve({
          command: 'code=$(curl -s -m 5 -o /dev/null -w "%{http_code}" "http://' + config.service.host + ':' + config.service.port + '/health"); echo "$code"',
          workdir: WORKDIR,
          timeoutMs: 10000,
          sandboxPolicy: { mode: 'read-only', workspaceRoot: '/' }
        })
        const run = await shell.run(spec)
        const code = String(run.stdout.text || '').trim()
        return { online: code !== '' && code !== '000', code: code }
      } catch (err) {
        return { online: false, message: String(err && err.message || err) }
      }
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

    // voice-submit carries a base64 WAV (up to ~30 s of audio, several MB);
    // 16 MiB headroom keeps one-shot calls within the bound.
    function readBody(req) {
      return new Promise((resolve, reject) => {
        const chunks = []
        let size = 0
        req.on('data', (chunk) => {
          size += chunk.length
          if (size > 16 * 1024 * 1024) {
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
      path: '/voice/api',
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
        const method = pathname.startsWith('/voice/api/') ? pathname.slice('/voice/api/'.length) : undefined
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
          sendJson(res, 500, { ok: false, message: message })
        }
      }
    }), 'voice-chat: /voice/api routes')
  }

  // ── diagnostic tools ────────────────────────────────────────────────────

  ctx.effect(() => {
    const tools = [
      {
        name: 'voice_client_diag',
        description: '读取语音聊天插件客户端上报的诊断事件（最近 30 条）：applied / effect-start / slot-register / mic-ready / mic-error / ui-state 等，含 detail 内容。',
        parameters: { type: 'object', properties: {} },
        output: {
          schema: { type: 'object', properties: { count: { type: 'number' }, log: { type: 'array' } }, additionalProperties: true },
          render(_args, value) {
            const v = value === null || typeof value !== 'object' ? {} : value
            const log = Array.isArray(v.log) ? v.log : []
            const brief = log.slice(-10).map(function (e) {
              const base = (e.phase || '?')
              const ex = e.extra === null || typeof e.extra !== 'object' ? null : e.extra
              if (ex === null) return base
              if (ex.agentId) return base + ' agent=' + ex.agentId
              if (ex.state) return base + '(' + ex.state + ')'
              if (ex.message) return base + ': ' + String(ex.message).slice(0, 60)
              if (ex.detail) return base + ': ' + String(ex.detail).slice(0, 60)
              if (ex.mode) return base + ' mode=' + ex.mode
              if (ex.text) return base + ': ' + String(ex.text).slice(0, 40)
              if (ex.sessionId) return base + ': ' + ex.sessionId
              return base
            }).join(' → ')
            return [{ type: 'text', text: '客户端诊断 ' + String(v.count || 0) + ' 条，最近：' + (brief || '（空）') }]
          }
        },
        async execute(_args, exec) {
          captureToolAgent(exec)
          return { count: diagLog.length, log: diagLog.slice(-15) }
        }
      },
      {
        name: 'vad_probe',
        description: '读取最近 20 条 VAD 遥测（每秒一条）：rms 当前声强、thresh 触发阈值、noiseFloor 噪声底、muted/busy/capturing 状态。用于调 VAD 阈值。',
        parameters: { type: 'object', properties: {} },
        output: {
          schema: { type: 'object', properties: { count: { type: 'number' }, samples: { type: 'array' } }, additionalProperties: true },
          render(_args, value) {
            const v = value === null || typeof value !== 'object' ? {} : value
            const s = Array.isArray(v.samples) ? v.samples : []
            const rows = s.slice(-10).map(function (e) {
              return 'rms=' + e.rms + ' 阈值=' + e.thresh + (e.muted ? ' [闭麦]' : '') + (e.capturing ? ' [捕获中]' : '') + (e.busy ? ' [思考中]' : '')
            })
            let peak = 0
            for (let i = 0; i < s.length; i++) { if (s[i].rms > peak) peak = s[i].rms }
            return [{ type: 'text', text: 'VAD 遥测 ' + String(v.count || 0) + ' 条，峰值 rms=' + peak + '：\n' + rows.join('\n') }]
          }
        },
        async execute(_args, exec) {
          captureToolAgent(exec)
          return { count: vadLog.length, samples: vadLog.slice(-20) }
        }
      },
      {
        name: 'agent_probe',
        description: '诊断并校准 agent 注入目标：捕获执行本工具的 agent（权威）作为注入目标，并返回跟踪的 agent、roots 的 id 对比。',
        parameters: { type: 'object', properties: {} },
        output: {
          schema: { type: 'object', properties: { myAgentId: { type: 'string' }, execAgentId: { type: 'string' }, lastToolAgentId: { type: 'string' }, syncSessionId: { type: 'string' }, rootCount: { type: 'number' }, rootIds: { type: 'array' } }, additionalProperties: true },
          render(_args, value) {
            const v = value === null || typeof value !== 'object' ? {} : value
            const roots = Array.isArray(v.rootIds) ? v.rootIds.join(',') : '?'
            return [{ type: 'text', text: 'agent 诊断：sync=' + String(v.syncSessionId || '(none)') + ' 执行中=' + String(v.execAgentId || '(none)') + ' lastTool=' + String(v.lastToolAgentId || '(none)') + ' | roots(' + String(v.rootCount || 0) + '): ' + roots }]
          }
        },
        async execute(_args, exec) {
          captureToolAgent(exec)
          const roots = []
          try {
            const r = agents.roots()
            for (let i = 0; i < r.length; i++) roots.push(String(r[i].id))
          } catch (err) { /* registry unavailable */ }
          const execAgent = exec !== null && typeof exec === 'object' ? exec.agent : undefined
          return {
            myAgentId: myAgent !== undefined ? String(myAgent.id) : '(none)',
            execAgentId: execAgent !== undefined ? String(execAgent.id) : '(none)',
            lastToolAgentId: lastToolAgent !== undefined ? String(lastToolAgent.id) : '(none)',
            syncSessionId: mySessionId !== undefined ? String(mySessionId) : '(none)',
            rootCount: roots.length,
            rootIds: roots
          }
        }
      }
    ]
    const disposers = tools.map(function (t) { return ctx.tools.register(t) })
    return function () {
      for (let i = disposers.length - 1; i >= 0; i--) disposers[i]()
    }
  }, 'voice-chat: diagnostic tools')
}
