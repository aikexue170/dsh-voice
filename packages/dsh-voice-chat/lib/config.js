// Static package configuration for the STT half of the dsh voice plugin.
//
// Resolution order for every value:
//   1. environment variables (DSH_VOICE_STT_*)
//   2. <package>/config.json (copy config.example.json to create it)
//   3. built-in defaults (generic Linux paths)
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function expandHome(value) {
  if (typeof value !== 'string' || value === '') return value
  if (value === '~') return os.homedir()
  if (value.startsWith('~/')) return path.join(os.homedir(), value.slice(2))
  return value
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function readPackageJson() {
  try {
    return JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'config.json'), 'utf8'))
  } catch (err) {
    return null
  }
}

export function loadSttConfig() {
  const file = readPackageJson()
  const fileService = file !== null && typeof file.service === 'object' && file.service !== null ? file.service : {}

  const settingsFile = expandHome(firstNonEmpty(
    process.env.DSH_VOICE_STT_SETTINGS_FILE,
    file !== null ? file.settingsFile : '',
    path.join(os.homedir(), '.dsh', 'voice-chat-settings.json')
  ))
  const stateDir = expandHome(firstNonEmpty(
    process.env.DSH_VOICE_STT_STATE_DIR,
    file !== null ? file.stateDir : '',
    '/tmp/asr-server'
  ))
  const tmpDir = expandHome(firstNonEmpty(
    process.env.DSH_VOICE_STT_TMP_DIR,
    file !== null ? file.tmpDir : '',
    '/tmp/voice-chat'
  ))
  const workdir = expandHome(firstNonEmpty(
    process.env.DSH_VOICE_STT_WORKDIR,
    file !== null ? file.workdir : '',
    '/tmp'
  ))

  const service = {
    condaEnv: firstNonEmpty(process.env.DSH_VOICE_STT_VLLM, fileService.condaEnv, 'vllm'),
    modelPath: expandHome(firstNonEmpty(
      process.env.DSH_VOICE_STT_MODEL_PATH,
      fileService.modelPath,
      path.join(os.homedir(), 'models', 'stt', 'Qwen3-ASR-1.7B')
    )),
    host: firstNonEmpty(process.env.DSH_VOICE_STT_HOST, fileService.host, '127.0.0.1'),
    port: firstNonEmpty(process.env.DSH_VOICE_STT_PORT, fileService.port, '8081'),
    gpuMem: firstNonEmpty(process.env.DSH_VOICE_STT_GPU_MEM, fileService.gpuMem, '0.10'),
    maxModelLen: firstNonEmpty(process.env.DSH_VOICE_STT_MAX_MODEL_LEN, fileService.maxModelLen, '8192'),
    extraArgs: firstNonEmpty(
      process.env.DSH_VOICE_STT_EXTRA_ARGS,
      fileService.extraArgs,
      '--enforce-eager --trust-remote-code --served-model-name qwen3-asr'
    )
  }

  return {
    packageDir: PACKAGE_DIR,
    settingsFile: settingsFile,
    stateDir: stateDir,
    tmpDir: tmpDir,
    workdir: workdir,
    asrPath: firstNonEmpty(file !== null ? file.asrPath : '', '/v1/audio/transcriptions'),
    asrModel: firstNonEmpty(process.env.DSH_VOICE_STT_ASR_MODEL, file !== null ? file.asrModel : '', 'qwen3-asr'),
    defaultService: service
  }
}
