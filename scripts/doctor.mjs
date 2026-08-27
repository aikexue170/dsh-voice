// Config resolver for scripts/doctor.sh.
// Prints the effective package configuration as JSON. It never starts or
// stops services and writes nothing.
import { loadTtsConfig } from '../packages/dsh-tts-voice-report/lib/config.js'
import { loadSttConfig } from '../packages/dsh-voice-chat/lib/config.js'

const tts = loadTtsConfig()
const stt = loadSttConfig()
console.log(JSON.stringify({
  tts: {
    repo: tts.repo,
    settingsFile: tts.settingsFile,
    pidFile: tts.pidFile,
    logFile: tts.logFile,
    voicesDir: tts.defaultVoicesDir,
    defaultModel: tts.defaultModel,
    service: tts.defaultService,
    models: tts.models
  },
  stt: {
    settingsFile: stt.settingsFile,
    stateDir: stt.stateDir,
    tmpDir: stt.tmpDir,
    workdir: stt.workdir,
    asrPath: stt.asrPath,
    asrModel: stt.asrModel,
    service: stt.defaultService
  }
}, null, 2))
