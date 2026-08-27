// Static package configuration for the TTS half of the dsh voice plugin.
//
// Resolution order for every value:
//   1. environment variables (DSH_VOICE_TTS_*)
//   2. <package>/config.json (copy config.example.json to create it)
//   3. built-in defaults (mostly generic Linux paths)
//
// The runtime settings (voice id, personas, playback mode, service fields)
// remain in the settings file and are editable from the plugin settings page.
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

const GENERIC_DEFAULT_CHARACTER = [
  '你是本机的语音播报助手。',
  '任务完成或需要用户行动时，用 2~4 句简短、口语化的话向用户汇报；',
  '不要使用 markdown，不要出现特殊符号；语气自然、清楚、不夸张。'
].join('')

const GENERIC_DEFAULT_NOTIFY_POLICY = [
  '语音播报规范（voice_report 工具）：在以下情况必须调用 voice_report 用语音提醒用户：',
  '1. 用户说完话时，回复一句话，告诉用户你打算开工；',
  '2. 完成一项任务或一段较重要的工作（包括后台任务/子任务结束时），简要汇报做了什么；',
  '3. 需要等待用户行动时（审批、回答、选择、试听、确认等），简要说明在等什么；',
  '4. 遇到靠自己难以解决的问题时，简要说明并请求用户帮助。',
  '规则：',
  '- 纯对话式交互（快问快答、确认理解）不需要播报；',
  '- 播报内容 2~4 句，口吻按工具描述中的角色设定。'
].join('\n')

export function loadTtsConfig() {
  const file = readPackageJson()
  const fileService = file !== null && typeof file.defaultService === 'object' && file.defaultService !== null ? file.defaultService : {}
  const fileModels = file !== null && typeof file.models === 'object' && file.models !== null ? file.models : null

  const repo = expandHome(firstNonEmpty(
    process.env.DSH_VOICE_TTS_REPO,
    file !== null ? file.repo : '',
    path.join(os.homedir(), 'gpt-sovits')
  ))
  const defaultVoicesDir = expandHome(firstNonEmpty(
    process.env.DSH_VOICE_TTS_VOICES_DIR,
    file !== null ? file.defaultVoicesDir : '',
    path.join(repo, 'voices')
  ))
  const service = {
    host: firstNonEmpty(process.env.DSH_VOICE_TTS_HOST, fileService.host, '127.0.0.1'),
    port: Number(process.env.DSH_VOICE_TTS_PORT || fileService.port || 9880),
    condaEnv: expandHome(firstNonEmpty(process.env.DSH_VOICE_TTS_PYTHON, fileService.condaEnv, 'python3')),
    launchArgs: firstNonEmpty(
      process.env.DSH_VOICE_TTS_LAUNCH_ARGS,
      fileService.launchArgs,
      'api_v2.py -a 127.0.0.1 -p 9880 -c GPT_SoVITS/configs/tts_infer.yaml'
    ),
    workdir: expandHome(firstNonEmpty(process.env.DSH_VOICE_TTS_WORKDIR, fileService.workdir, repo))
  }
  if (!Number.isInteger(service.port) || service.port <= 0 || service.port > 65535) service.port = 9880

  const builtinModels = {
    base: {
      label: '官方基座 v2ProPlus（零样本克隆）',
      config: 'GPT_SoVITS/configs/tts_infer.yaml',
      gpt: 'GPT_SoVITS/pretrained_models/s1v3.ckpt',
      sovits: 'GPT_SoVITS/pretrained_models/v2Pro/s2Gv2ProPlus.pth',
      version: 'v2ProPlus'
    }
  }
  const models = fileModels !== null && Object.keys(fileModels).length > 0 ? fileModels : builtinModels
  for (const id of Object.keys(models)) {
    const m = models[id]
    if (m === null || typeof m !== 'object') continue
    if (typeof m.label !== 'string' || m.label.trim() === '') m.label = id
    for (const key of ['config', 'gpt', 'sovits']) {
      if (typeof m[key] !== 'string') m[key] = ''
    }
    if (typeof m.version !== 'string' || m.version.trim() === '') m.version = 'v2ProPlus'
  }

  const defaultModel = firstNonEmpty(
    process.env.DSH_VOICE_TTS_DEFAULT_MODEL,
    file !== null ? file.defaultModel : '',
    models.base !== undefined ? 'base' : Object.keys(models)[0]
  )
  const activeDefaultModel = models[defaultModel] !== undefined ? defaultModel : Object.keys(models)[0]

  const emotions = file !== null && typeof file.emotions === 'object' && file.emotions !== null ? file.emotions : {
    caring: '劝慰',
    playful: '俏皮',
    confident: '自信'
  }
  const defaultEmotionRefs = {}
  for (const key of Object.keys(emotions)) {
    const ref = file !== null && typeof file.defaultEmotionRefs === 'object' && file.defaultEmotionRefs !== null
      ? file.defaultEmotionRefs[key]
      : ''
    defaultEmotionRefs[key] = typeof ref === 'string' ? ref : ''
  }

  const tmpDir = expandHome(firstNonEmpty(file !== null ? file.tmpDir : '', path.join(repo, 'tmp')))
  const settingsFile = expandHome(firstNonEmpty(
    process.env.DSH_VOICE_TTS_SETTINGS_FILE,
    file !== null ? file.settingsFile : '',
    path.join(repo, 'tts-notify-settings.json')
  ))

  return {
    packageDir: PACKAGE_DIR,
    repo: repo,
    tmpDir: tmpDir,
    settingsFile: settingsFile,
    pidFile: path.join(tmpDir, 'api_v2.pid'),
    logFile: path.join(tmpDir, 'api_v2.log'),
    defaultVoicesDir: defaultVoicesDir,
    defaultService: service,
    models: models,
    defaultModel: activeDefaultModel,
    emotions: emotions,
    defaultEmotionRefs: defaultEmotionRefs,
    defaultCharacter: firstNonEmpty(file !== null ? file.defaultCharacter : '', GENERIC_DEFAULT_CHARACTER),
    defaultNotifyPolicy: firstNonEmpty(file !== null ? file.defaultNotifyPolicy : '', GENERIC_DEFAULT_NOTIFY_POLICY)
  }
}
