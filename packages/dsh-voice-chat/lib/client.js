window.__ModuleLoader__.load({
  id: "@aikexue170/dsh-voice-chat",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    const React = require('react');

    // ── /voice/api client (same-origin POST JSON to the host plugin route) ──
    function call(method, args) {
      return fetch('/voice/api/' + encodeURIComponent(method), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(args === undefined ? {} : args)
      }).then((res) => res.json().then((value) => {
        if (!res.ok) {
          const message = value !== null && typeof value === 'object' && typeof value.message === 'string'
            ? value.message
            : res.status + ' ' + res.statusText
          const err = new Error(message)
          err.ok = false
          throw err
        }
        return value
      }))
    }

    function diag(phase, extra) {
      try {
        call('client-diag', { phase: phase, ts: Date.now(), extra: extra === undefined ? null : extra })
          .catch(function () { /* host offline */ })
      } catch (err) { /* host offline */ }
    }

    const css = [
      '.vc-pill{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 11px;flex:none;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(148,163,184,0.12));border:1px solid var(--dsw-alias-border-l2,rgba(148,163,184,0.35));color:var(--dsw-alias-label-primary,#e5e7eb);font-size:11px;line-height:14px;cursor:pointer;user-select:none;touch-action:none;white-space:nowrap}',
      '.vc-pill:hover{border-color:var(--dsw-alias-border-l3,rgba(148,163,184,0.7))}',
      '.vc-pill-dot{width:9px;height:9px;border-radius:50%;background:#64748b;flex:none}',
      '.vc-pill.vc-listening .vc-pill-dot{background:#4ade80}',
      '.vc-pill.vc-capturing .vc-pill-dot{background:#f87171;animation:vc-pulse 0.9s infinite}',
      '.vc-pill.vc-processing .vc-pill-dot{background:#fbbf24}',
      '.vc-pill.vc-muted .vc-pill-dot{background:#94a3b8}',
      '.vc-pill.vc-waitcal .vc-pill-dot{background:#a78bfa;animation:vc-pulse 1.2s infinite}',
      '.vc-pill.vc-error .vc-pill-dot{background:#f87171}',
      '.vc-pill.vc-off .vc-pill-dot{background:#475569}',
      '.vc-pill.vc-disabled .vc-pill-dot{background:#334155}',
      '.vc-pill.vc-pushidle .vc-pill-dot{background:#38bdf8}',
      '.vc-pill.vc-starting .vc-pill-dot{background:#fbbf24;animation:vc-pulse 1.2s infinite}',
      '@keyframes vc-pulse{50%{opacity:0.3}}',
      '.vc-pill-text{max-width:150px;overflow:hidden;text-overflow:ellipsis}',
      '.vc-set{display:flex;flex-direction:column;gap:14px;max-width:640px;padding:4px 0 12px}',
      '.vc-set .field{display:flex;align-items:center;gap:10px;font-size:13px}',
      '.vc-set .field label{flex:none;min-width:130px;opacity:0.85}',
      '.vc-set .field select{flex:1;min-width:0;background:var(--dsw-alias-bg-layer-2,rgba(148,163,184,0.12));border:1px solid var(--dsw-alias-border-l2,rgba(148,163,184,0.35));border-radius:6px;color:inherit;font-size:12px;padding:4px 8px}',
      '.vc-set .field input[type=text],.vc-set .field input:not([type]){flex:1;min-width:0;background:var(--dsw-alias-bg-layer-2,rgba(148,163,184,0.12));border:1px solid var(--dsw-alias-border-l2,rgba(148,163,184,0.35));border-radius:6px;color:inherit;font-size:12px;padding:4px 8px}',
      '.vc-set .field.mono input{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}',
      '.vc-set .desc{font-size:12px;opacity:0.6;margin-top:2px}',
      '.vc-set input[type=checkbox]{width:16px;height:16px;accent-color:var(--dsw-alias-accent,#8b5cf6)}',
      '.vc-set button{background:var(--dsw-alias-bg-layer-2,rgba(148,163,184,0.12));border:1px solid var(--dsw-alias-border-l2,rgba(148,163,184,0.35));border-radius:8px;color:inherit;font-size:13px;padding:6px 18px;cursor:pointer}',
      '.vc-set button:hover{border-color:var(--dsw-alias-border-l3,rgba(148,163,184,0.7))}',
      '.vc-set button:disabled{opacity:0.5;cursor:default}',
      '.vc-set .status{font-size:12px;min-height:18px}',
      '.vc-set .status.ok{color:#4ade80}',
      '.vc-set .status.err{color:#f87171}',
      '.vc-set h3{font-size:14px;margin:6px 0 2px}',
      '.vc-set .row{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l1,rgba(148,163,184,0.18));border-radius:10px}',
      '.vc-set .row .sec{font-size:13px;font-weight:600;opacity:0.9}',
      '.vc-set .grid{display:grid;grid-template-columns:1fr;gap:8px}',
      '.vc-set .actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.vc-set .hint{font-size:11px;opacity:0.55;line-height:1.5}'
    ].join('\n')

    function encodeWav(frames, sr) {
      const frameLen = frames[0].length
      const n = frames.length * frameLen
      const buf = new ArrayBuffer(44 + n * 2)
      const v = new DataView(buf)
      function ws(o, s) { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
      ws(0, 'RIFF')
      v.setUint32(4, 36 + n * 2, true)
      ws(8, 'WAVE')
      ws(12, 'fmt ')
      v.setUint32(16, 16, true)
      v.setUint16(20, 1, true)
      v.setUint16(22, 1, true)
      v.setUint32(24, sr, true)
      v.setUint32(28, sr * 2, true)
      v.setUint16(32, 2, true)
      v.setUint16(34, 16, true)
      ws(36, 'data')
      v.setUint32(40, n * 2, true)
      let off = 44
      for (let f = 0; f < frames.length; f++) {
        const fr = frames[f]
        for (let i = 0; i < fr.length; i++) {
          let s = fr[i]
          if (s > 1) s = 1
          else if (s < -1) s = -1
          v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true)
          off += 2
        }
      }
      const bytes = new Uint8Array(buf)
      let bin = ''
      const CH = 8192
      for (let i = 0; i < bytes.length; i += CH) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH))
      }
      return window.btoa(bin)
    }

    function SessionSync(props) {
      const sessionId = props !== null && typeof props === 'object' && typeof props.sessionId === 'string' ? props.sessionId : ''
      React.useEffect(function () {
        if (sessionId !== '') {
          call('voice-sync', { sessionId: sessionId }).catch(function () { /* host offline */ })
        }
      }, [sessionId])
      return null
    }

    const ctl = {
      eng: null,
      pollTimer: null,
      hostTimer: null,
      state: { state: 'starting', detail: '正在启动麦克风…' },
      listeners: [],
      capturing: false,
      processing: false,
      frames: [],
      startCount: 0,
      silenceMs: 0,
      captureStart: 0,
      noiseFloor: 0.001,
      muted: false,
      busy: false,
      enabled: true,
      autoStart: true,
      mode: 'auto',
      calibrated: true,
      lastRms: 0,
      lastThresh: 0,
      pollN: 0,

      on(fn) {
        this.listeners.push(fn)
        const self = this
        return function () {
          const i = self.listeners.indexOf(fn)
          if (i >= 0) self.listeners.splice(i, 1)
        }
      },
      emit() {
        const self = this
        for (let i = 0; i < self.listeners.length; i++) self.listeners[i](self.state)
      },
      setState(state, detail) {
        this.state = { state: state, detail: detail === undefined ? this.state.detail : String(detail) }
        this.emit()
        diag('ui-state', { state: state, detail: this.state.detail })
      },
      uiState() {
        const s = this.state.state
        if (s === 'error' || s === 'off') return s
        if (this.enabled !== true) return 'disabled'
        if (this.eng === null) return 'starting'
        if (this.processing) return 'processing'
        if (this.capturing) return 'capturing'
        if (this.muted) return 'muted'
        if (this.mode === 'push') return 'pushidle'
        if (this.calibrated !== true) return 'waitcal'
        return 'listening'
      },
      pushDown() {
        if (this.eng === null || this.processing || this.muted === true || this.enabled !== true) return
        if (this.capturing) return
        this.capturing = true
        this.frames = []
        this.silenceMs = 0
        this.captureStart = Date.now()
        this.setState('capturing', '说话中…')
        diag('push-start')
      },
      pushUp() {
        if (!this.capturing) return
        diag('push-end', { dur: Date.now() - (this.captureStart || 0) })
        this.finish()
      },
      start(win) {
        const self = this
        if (this.eng !== null) return
        this.setState('starting', '正在启动麦克风…')
        const AC = win.AudioContext !== undefined ? win.AudioContext : win.webkitAudioContext
        if (AC === undefined) { this.setState('error', '浏览器无 Web Audio API'); return }
        win.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (stream) {
          const ac = new AC()
          const src = ac.createMediaStreamSource(stream)
          const analyser = ac.createAnalyser()
          analyser.fftSize = 2048
          src.connect(analyser)
          if (ac.resume !== undefined) ac.resume().catch(function () {})
          self.eng = { ac: ac, stream: stream, analyser: analyser, data: new Float32Array(analyser.fftSize) }
          self.pollTimer = window.setInterval(function () { self.poll() }, 40)
          self.hostTimer = window.setInterval(function () { self.pollHost() }, 400)
          self.setState(self.uiState(), '监听中')
          diag('mic-ready', { sampleRate: ac.sampleRate })
        }).catch(function (err) {
          self.setState('error', '麦克风不可用：' + String(err && err.message || err))
          diag('mic-error', { message: String(err && err.message || err) })
        })
      },
      stop() {
        if (this.pollTimer !== null) { window.clearInterval(this.pollTimer); this.pollTimer = null }
        if (this.hostTimer !== null) { window.clearInterval(this.hostTimer); this.hostTimer = null }
        if (this.eng !== null) {
          for (let i = 0; i < this.eng.stream.getTracks().length; i++) this.eng.stream.getTracks()[i].stop()
          if (this.eng.ac.close !== undefined) this.eng.ac.close().catch(function () {})
          this.eng = null
        }
        this.capturing = false
        this.processing = false
      },
      toggle() {
        if (this.enabled !== true) {
          this.setState('disabled', '已停用（设置→语音聊天 开启）')
          return
        }
        if (this.state.state === 'off' || this.state.state === 'error') {
          this.start(window)
        } else {
          this.stop()
          this.setState('off', '已手动关闭（点击重新开启）')
        }
      },
      pollHost() {
        if (this.eng === null) return
        const self = this
        call('voice-state').then(function (res) {
          const wasEnabled = self.enabled
          self.muted = res !== null && res.ttsActive === true
          self.busy = res !== null && res.agentBusy === true
          self.enabled = res === null || res.enabled !== false
          self.mode = res !== null && typeof res.mode === 'string' ? res.mode : 'auto'
          self.calibrated = res !== null && res.calibrated === true
          if (!self.muted) self.noiseFloor = 0.001
          if (self.enabled !== wasEnabled) {
            if (!self.enabled) {
              self.stop()
              self.setState('disabled', '已停用（设置→语音聊天 开启）')
              diag('disabled')
              return
            }
            if (self.autoStart === true) {
              self.start(window)
              diag('re-enabled')
              return
            }
          }
          const detail = self.calibrated !== true ? '等待 agent 校准…' : (self.mode === 'push' ? '按住说话' : self.state.detail)
          self.setState(self.uiState(), detail)
        }).catch(function () { /* host offline */ })
      },
      finish() {
        const self = this
        const captured = this.frames
        const dur = Date.now() - this.captureStart
        this.capturing = false
        this.frames = []
        if (dur < 300) { this.setState(this.uiState()); return }
        this.processing = true
        this.setState('processing', '识别中…')
        let b64 = ''
        try { b64 = encodeWav(captured, this.eng.ac.sampleRate) }
        catch (err) { this.processing = false; this.setState('error', '编码失败：' + String(err && err.message || err)); return }
        call('voice-submit', { b64: b64 }).then(function (res) {
          self.processing = false
          if (res !== null && res.ok === true) {
            const text = res.text !== undefined ? String(res.text) : ''
            self.setState(self.uiState(), text !== '' ? '已注入：' + text.slice(0, 40) + (text.length > 40 ? '…' : '') : '未识别到有效内容')
          } else {
            self.setState(self.uiState(), res !== null && res.message !== undefined ? String(res.message) : '处理失败')
          }
        }).catch(function (err) {
          self.processing = false
          self.setState(self.uiState(), '请求失败：' + String(err && err.message || err))
        })
      },
      poll() {
        if (this.eng === null || this.processing || this.enabled !== true) return
        const e = this.eng
        e.analyser.getFloatTimeDomainData(e.data)
        let sum = 0
        for (let i = 0; i < e.data.length; i++) sum += e.data[i] * e.data[i]
        const rms = Math.sqrt(sum / e.data.length)
        this.lastRms = rms
        if (this.mode === 'push') {
          if (this.capturing) {
            const copy = new Float32Array(e.data)
            this.frames.push(copy)
          }
          return
        }
        if (!this.capturing) {
          const startThresh = Math.max(this.noiseFloor * 3.0, 0.004)
          this.lastThresh = startThresh
          if (rms < startThresh) {
            this.noiseFloor = this.noiseFloor * 0.95 + rms * 0.05
            this.startCount = 0
          } else if (!this.muted && this.calibrated === true) {
            this.startCount += 1
            if (this.startCount >= 4) {
              this.capturing = true
              this.frames = []
              this.silenceMs = 0
              this.captureStart = Date.now()
              this.setState('capturing', '说话中…')
            }
          }
        } else {
          const copy = new Float32Array(e.data)
          this.frames.push(copy)
          const endThresh = Math.max(this.noiseFloor * 2.5, 0.003)
          if (rms < endThresh) this.silenceMs += 40
          else this.silenceMs = 0
          const dur = Date.now() - this.captureStart
          if (this.silenceMs >= 700 || dur >= 30000) this.finish()
        }
        this.pollN += 1
        if (this.pollN % 25 === 0) {
          try {
            call('vad-dump', {
              rms: Math.round(rms * 100000) / 100000,
              thresh: Math.round(this.lastThresh * 100000) / 100000,
              noiseFloor: Math.round(this.noiseFloor * 100000) / 100000,
              muted: this.muted === true,
              busy: this.busy === true,
              capturing: this.capturing === true
            }).catch(function () { /* host offline */ })
          } catch (err) { /* host offline */ }
        }
      }
    }

    function SettingsPage() {
      const h = React.createElement
      const [cfg, setCfg] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [status, setStatus] = React.useState(null)

      const load = function () {
        return call('voice-config', { method: 'get' }).then(function (d) {
          const c = d !== null && d.ok === true && d.config !== null && typeof d.config === 'object' ? d.config : null
          if (c !== null) {
            setCfg({ mode: c.mode || (c.enabled !== false ? 'auto' : 'off'), serviceOnline: d !== null && d.serviceOnline === true, service: c.service })
            ctl.enabled = c.enabled !== false
            ctl.autoStart = c.autoStart !== false
            ctl.mode = c.mode || (c.enabled !== false ? 'auto' : 'off')
          }
          return d
        }).catch(function () { return null })
      }

      React.useEffect(function () { load() }, [])

      const set = function (patch) { setCfg(function (f) { return Object.assign({}, f, patch) }) }
      const setSvc = function (patch) { setCfg(function (f) { return Object.assign({}, f, { service: Object.assign({}, f.service, patch) }) }) }

      const save = function () {
        const next = {
          mode: cfg.mode === 'push' || cfg.mode === 'off' ? cfg.mode : 'auto',
          service: cfg.service
        }
        setBusy(true)
        setStatus(null)
        call('voice-config', { method: 'save', config: next }).then(function (d) {
          if (d !== null && d.ok === true) {
            ctl.mode = next.mode
            ctl.enabled = next.mode !== 'off'
            ctl.autoStart = next.mode !== 'off'
            setStatus({ kind: 'ok', text: '已保存。' + (next.mode === 'off' ? '语音已关闭。' : next.mode === 'push' ? '按住说话模式已开启。' : '常开识别模式已开启。') })
            diag('settings-saved', { mode: next.mode })
          } else {
            setStatus({ kind: 'err', text: String(d !== null && d.message !== undefined ? d.message : '保存失败') })
          }
        }).catch(function (err) {
          setStatus({ kind: 'err', text: '保存失败：' + String(err && err.message !== undefined ? err.message : err) })
        }).then(function () { setBusy(false) })
      }

      const svcAction = function (method) {
        setBusy(true)
        setStatus(null)
        call('asr-service', { method: method }).then(function (d) {
          setStatus({ kind: d !== null && d.ok === true ? 'ok' : 'err', text: String(d !== null && d.message !== undefined ? d.message : '操作失败') })
          return load()
        }).catch(function (err) {
          setStatus({ kind: 'err', text: String(err && err.message !== undefined ? err.message : err) })
        }).then(function () { setBusy(false) })
      }

      if (cfg === null) {
        return h('div', { className: 'vc-set' }, '加载设置中…')
      }
      const online = cfg.serviceOnline === true
      const svc = cfg.service !== null && typeof cfg.service === 'object' ? cfg.service : {}
      const modeOpts = [
        { v: 'off', t: '关闭（不使用语音）' },
        { v: 'auto', t: '常开识别（自动检测说话）' },
        { v: 'push', t: '按住说话（按住胶囊录音）' }
      ]
      return h('div', { className: 'vc-set' },
        h('div', { className: 'row' },
          h('div', { className: 'sec' }, '输入模式'),
          h('div', { className: 'field' },
            h('label', { htmlFor: 'vc-mode' }, '语音输入模式'),
            h('select', { id: 'vc-mode', value: cfg.mode || 'auto', onChange: function (e) { set({ mode: e.target.value }) } },
              modeOpts.map(function (o) { return h('option', { key: o.v, value: o.v }, o.t) })
            )
          ),
          h('div', { className: 'desc' }, '常开识别：说话自动识别；按住说话：按住输入栏的语音胶囊录音，松开识别，杜绝视频/环境音误触发')
        ),
        h('div', { className: 'row' },
          h('div', { className: 'sec' }, '识别服务（STT · Qwen3-ASR）'),
          h('div', { className: 'status ' + (online ? 'ok' : 'err') }, online
            ? '● 运行中（' + svc.host + ':' + svc.port + '）'
            : '● 未运行（说话无法识别，可点「启动服务」）'),
          h('div', { className: 'grid' },
            h('div', { className: 'field mono' }, h('label', null, 'vllm 路径'), h('input', { value: svc.condaEnv, onChange: function (e) { setSvc({ condaEnv: e.target.value }) } })),
            h('div', { className: 'field mono' }, h('label', null, '模型目录'), h('input', { value: svc.modelPath, onChange: function (e) { setSvc({ modelPath: e.target.value }) } })),
            h('div', { className: 'field mono' }, h('label', null, 'host'), h('input', { value: svc.host, onChange: function (e) { setSvc({ host: e.target.value }) } })),
            h('div', { className: 'field mono' }, h('label', null, 'port'), h('input', { value: svc.port, onChange: function (e) { setSvc({ port: e.target.value }) } })),
            h('div', { className: 'field mono' }, h('label', null, 'GPU 显存占比'), h('input', { value: svc.gpuMem, onChange: function (e) { setSvc({ gpuMem: e.target.value }) } })),
            h('div', { className: 'field mono' }, h('label', null, 'max-model-len'), h('input', { value: svc.maxModelLen, onChange: function (e) { setSvc({ maxModelLen: e.target.value }) } })),
            h('div', { className: 'field mono' }, h('label', null, '额外启动参数'), h('input', { value: svc.extraArgs, onChange: function (e) { setSvc({ extraArgs: e.target.value }) } }))
          ),
          h('div', { className: 'actions' },
            h('button', { disabled: busy, onClick: function () { svcAction('start') } }, '启动服务'),
            h('button', { disabled: busy, onClick: function () { svcAction('stop') } }, '停止服务'),
            h('button', { disabled: busy, onClick: function () { svcAction('status') } }, '检查状态')
          ),
          h('div', { className: 'hint' }, '启动方式：nohup <vllm 路径> serve <模型目录> --host <host> --port <port> --gpu-memory-utilization <占比> --max-model-len <长度> <额外参数>，pid 记录于 /tmp/asr-server/vllm.pid，日志 /tmp/asr-server/vllm.log。修改配置后需点「保存设置」再启动。加载约 10~30 秒。')
        ),
        h('div', { className: 'status ' + (status !== null ? status.kind : '') }, status !== null ? status.text : ''),
        h('div', { className: 'actions' },
          h('button', { className: 'primary', disabled: busy, onClick: save }, busy === true ? '保存中…' : '保存设置')
        )
      )
    }

    function VoicePill() {
      const [ui, setUi] = React.useState(ctl.state)
      React.useEffect(function () {
        const off = ctl.on(setUi)
        let disposed = false
        if (window === undefined || window === null) {
          ctl.setState('error', '无法访问浏览器窗口（window 不可用）')
          diag('window-missing')
          return function () { disposed = true; off() }
        }
        if (window.navigator === undefined || window.navigator.mediaDevices === undefined || window.navigator.mediaDevices.getUserMedia === undefined) {
          ctl.setState('error', '浏览器无 getUserMedia（需要 http://127.0.0.1 安全上下文）')
          diag('getUserMedia-missing')
          return function () { disposed = true; off() }
        }
        call('voice-state').then(function (res) {
          if (disposed) return
          ctl.enabled = res === null || res.enabled !== false
          ctl.autoStart = res === null || res.autoStart !== false
          ctl.mode = res !== null && typeof res.mode === 'string' ? res.mode : 'auto'
          ctl.calibrated = res !== null && res.calibrated === true
          if (ctl.enabled !== true) {
            ctl.setState('disabled', '已停用（设置→语音聊天 开启）')
          } else if (ctl.autoStart !== true) {
            ctl.setState('off', '已关闭（点击重新开启）')
          } else {
            ctl.start(window)
          }
        }).catch(function () {
          if (disposed) return
          ctl.start(window)
        })
        diag('effect-start')
        return function () {
          disposed = true
          off()
          ctl.stop()
          diag('effect-cleanup')
        }
      }, [])

      const label = {
        starting: '启动中',
        listening: '监听中',
        capturing: '说话中',
        processing: '识别中',
        muted: '闭麦·我在说',
        waitcal: '待校准',
        pushidle: '按住说话',
        disabled: '已停用',
        error: '麦克风错误',
        off: '已关闭'
      }[ui.state] || ui.state

      const isPush = ctl.mode === 'push'
      const events = isPush ? {
        onPointerDown: function (e) {
          if (e !== null && typeof e === 'object' && e.preventDefault !== undefined) e.preventDefault()
          ctl.pushDown()
        },
        onPointerUp: function () { ctl.pushUp() },
        onPointerLeave: function () { ctl.pushUp() },
        onPointerCancel: function () { ctl.pushUp() }
      } : {
        onClick: function () { ctl.toggle() }
      }

      return React.createElement('button', {
        className: 'vc-pill vc-' + ui.state,
        title: '语音聊天 — ' + label + ' · ' + ui.detail + (ctl.busy ? '（我在思考）' : '') + (isPush ? '（按住说话）' : '（点击开关；设置页可配置）'),
        ...events
      },
        React.createElement('span', { className: 'vc-pill-dot' }),
        React.createElement('span', { className: 'vc-pill-text' }, label)
      )
    }

    function apply(ctx) {
      ctx.effect(function () {
        const tag = document.createElement('style')
        tag.dataset.plugin = '@aikexue170/dsh-voice-chat'
        tag.dataset.pluginCss = '@aikexue170/dsh-voice-chat/main'
        tag.textContent = css
        document.head.appendChild(tag)
        return function () { tag.remove() }
      }, 'voice-chat: styles')

      ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
        { name: 'conversation.input.left', id: 'voice-chat-pill', order: 10, label: '语音聊天' },
        () => React.createElement(VoicePill)
      ))

      ctx.slots.inject('settings.section', () => ctx.slots.register(
        { name: 'settings.section', id: 'voice-chat', order: 90, label: '语音聊天' },
        () => React.createElement(SettingsPage)
      ))

      ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register(
        { name: 'conversation.session.header.actions', id: 'voice-chat-sync', order: 90, label: '' },
        (props) => React.createElement(SessionSync, props)
      ))
    }

    exports.inject = ['slots']
    exports.apply = apply
    return module.exports;
  }
});
