window.__ModuleLoader__.load({
	id: "@aikexue170/dsh-tts-voice-report",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		//#region client
		const React = require('react');

		// ── /tts/api client (same-origin fetch to the host plugin route) ──
		async function call(method, args) {
			const res = await fetch('/tts/api/' + encodeURIComponent(method), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(args === undefined ? {} : args)
			});
			let value = null
			try { value = await res.json() } catch (err) { value = null }
			if (!res.ok) {
				const message = value !== null && typeof value.message === 'string' ? value.message : res.status + ' ' + res.statusText
				const err = new Error(message)
				err.ok = false
				throw err
			}
			return value
		}

		const css = [
			'.gsvt { display:flex; flex-direction:column; gap:20px; font-size:13px; color:var(--dsw-alias-label-primary); }',
			'.gsvt h3 { margin:0; font-size:14px; }',
			'.gsvt .row { display:flex; flex-direction:column; gap:10px; padding-bottom:16px; border-bottom:1px solid var(--dsw-alias-border-l1); }',
			'.gsvt .sec { font-size:12px; font-weight:600; color:var(--dsw-alias-label-secondary); letter-spacing:.05em; }',
			'.gsvt label { font-size:12px; color:var(--dsw-alias-label-secondary); line-height:1.5; }',
			'.gsvt input, .gsvt select, .gsvt textarea { background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); border:1px solid var(--dsw-alias-border-l2); border-radius:6px; padding:8px; font:inherit; width:100%; box-sizing:border-box; }',
			'.gsvt textarea { resize:vertical; min-height:76px; line-height:1.6; }',
			'.gsvt .grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }',
			'.gsvt .span2 { grid-column: span 2; }',
			'.gsvt .mono { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; }',
			'.gsvt .field { display:flex; flex-direction:column; gap:4px; }',
			'.gsvt .actions { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }',
			'.gsvt button { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); border:1px solid var(--dsw-alias-border-l2); border-radius:6px; padding:6px 14px; font:inherit; cursor:pointer; }',
			'.gsvt button:disabled { opacity:.55; cursor:default; }',
			'.gsvt button.primary { background:var(--dsw-alias-button-primary-fill); border-color:var(--dsw-alias-button-primary-fill); color:var(--dsw-alias-label-primary-foreground); }',
			'.gsvt button.danger { border-color:var(--dsw-alias-state-error-primary); color:var(--dsw-alias-state-error-primary); }',
			'.gsvt .status { font-size:12px; min-height:16px; }',
			'.gsvt .status.ok { color:var(--dsw-alias-state-success-primary); }',
			'.gsvt .status.err { color:var(--dsw-alias-state-error-primary); }',
			'.gsvt .hint { font-size:12px; color:var(--dsw-alias-label-secondary); line-height:1.7; }',
			'.gsvt .emo-row { display:grid; grid-template-columns:140px 1fr auto; gap:8px; align-items:center; }'
		].join('\n')

		function insertStyles() {
			if (typeof document === 'undefined') return null
			const tagId = '@aikexue170/dsh-tts-voice-report/settings'
			if (document.querySelector('style[data-plugin-css="' + tagId + '"]') !== null) return null
			const tag = document.createElement('style')
			tag.dataset.plugin = '@aikexue170/dsh-tts-voice-report'
			tag.dataset.pluginCss = tagId
			tag.textContent = css
			document.head.appendChild(tag)
			return tag
		}

		const h = React.createElement
		const useState = React.useState
		const useEffect = React.useEffect

		function Field(label, node, span) {
			return h('div', { className: 'field' + (span ? ' span2' : '') },
				label !== null ? h('label', null, label) : null, node)
		}

		function Page() {
			const [data, setData] = useState(null)
			const [form, setForm] = useState(null)
			const [status, setStatus] = useState(null)
			const [svcStatus, setSvcStatus] = useState(null)
			const [busy, setBusy] = useState(false)
			const [confirmDelete, setConfirmDelete] = useState(null)
			const [emoStatus, setEmoStatus] = useState(null)

			const load = () => {
				return call('getSettings', {}).then((d) => {
					setData(d)
					setForm({
						voiceId: d.voiceId,
						sentenceGapMs: String(d.sentenceGapMs !== undefined ? d.sentenceGapMs : 350),
						playbackMode: d.playbackMode || 'streaming',
						characters: Array.isArray(d.characters) && d.characters.length > 0
							? d.characters.map((c) => ({ id: String(c.id), text: typeof c.text === 'string' ? c.text : '' }))
							: [{ id: 'default', text: d.character || d.defaultCharacter || '' }],
						characterId: d.characterId || (Array.isArray(d.characters) && d.characters.length > 0 ? String(d.characters[0].id) : 'default'),
						notifyPolicy: d.notifyPolicy,
						emotionRefs: d.emotionRefs !== null && typeof d.emotionRefs === 'object' ? Object.assign({}, d.emotionRefs) : {},
						voicesDir: d.voicesDir,
						outputDevice: d.outputDevice || '',
						service: {
							host: String(d.service.host),
							port: String(d.service.port),
							condaEnv: d.service.condaEnv,
							launchArgs: d.service.launchArgs,
							workdir: d.service.workdir
						}
					})
					return d
				}).catch((err) => {
					setStatus({ kind: 'err', text: '加载设置失败：' + String(err && err.message !== undefined ? err.message : err) })
					return null
				})
			}

			useEffect(() => { load() }, [])

			const set = (patch) => setForm((f) => Object.assign({}, f, patch))
			const setSvc = (patch) => setForm((f) => Object.assign({}, f, { service: Object.assign({}, f.service, patch) }))

			// ── persona（角色人设）management: multiple presets, one selected ──
			const currentPersona = (f) => {
				const list = f.characters
				return list.find((c) => c.id === f.characterId) || list[0] || { id: 'default', text: '' }
			}
			const patchPersonaText = (text) => setForm((f) => {
				const cur = currentPersona(f)
				return Object.assign({}, f, { characters: f.characters.map((c) => (c.id === cur.id ? { id: c.id, text: text } : c)) })
			})
			const patchPersonaId = (newId) => setForm((f) => {
				const cur = currentPersona(f)
				return Object.assign({}, f, {
					characters: f.characters.map((c) => (c.id === cur.id ? { id: newId, text: c.text } : c)),
					characterId: newId
				})
			})
			const addPersona = () => setForm((f) => {
				const id = 'persona-' + Date.now()
				return Object.assign({}, f, { characters: f.characters.concat([{ id: id, text: '' }]), characterId: id })
			})
			const deletePersona = () => {
				const cur = currentPersona(form)
				if (form.characters.length <= 1) return
				if (confirmDelete !== 'persona:' + cur.id) { setConfirmDelete('persona:' + cur.id); return }
				setForm((f) => {
					const cur2 = currentPersona(f)
					let characters = f.characters.filter((c) => c.id !== cur2.id)
					if (characters.length === 0) characters = [{ id: 'default', text: '' }]
					const characterId = characters.some((c) => c.id === f.characterId) ? f.characterId : characters[0].id
					return Object.assign({}, f, { characters: characters, characterId: characterId })
				})
				setConfirmDelete(null)
			}

			const save = () => {
				setBusy(true)
				setStatus(null)
				call('saveSettings', form)
					.then((d) => {
						if (d.ok === true) {
							const bits = []
							if (d.toolDescriptionChanged === true) bits.push('汇报工具的播报角色已更新')
							if (d.promptInjectionChanged === true) bits.push('播报时机规范已注入/更新到系统提示词')
							setStatus({ kind: 'ok', text: bits.length > 0 ? '已保存。' + bits.join('；') + '。' : '已保存。' })
							load()
						} else {
							setStatus({ kind: 'err', text: String(d.message || '保存失败') })
						}
					})
					.catch((err) => setStatus({ kind: 'err', text: '保存失败：' + String(err && err.message !== undefined ? err.message : err) }))
					.then(() => setBusy(false))
			}

			const preview = () => {
				setBusy(true)
				setStatus(null)
				call('testVoice', { voiceId: form.voiceId })
					.then((d) => setStatus({ kind: d.ok === true ? 'ok' : 'err', text: String(d.message || (d.ok === true ? '试听完成。' : '试听失败')) }))
					.catch((err) => setStatus({ kind: 'err', text: '试听失败：' + String(err && err.message !== undefined ? err.message : err) }))
					.then(() => setBusy(false))
			}

			const previewEmotion = (k) => {
				setBusy(true)
				setEmoStatus(null)
				call('testVoice', { emotion: k, text: '这是一段情绪试听。如果能听清这句话，说明情绪参考链路工作正常。' })
					.then((d) => setEmoStatus({ kind: d.ok === true ? 'ok' : 'err', text: '「' + (data !== null && data.emotions !== null && data.emotions[k] !== undefined ? data.emotions[k] : k) + '」试听：' + String(d.message || '') }))
					.catch((err) => setEmoStatus({ kind: 'err', text: '试听失败：' + String(err && err.message !== undefined ? err.message : err) }))
					.then(() => setBusy(false))
			}

			const svcAction = (method) => {
				setBusy(true)
				setSvcStatus(null)
				call(method, {})
					.then((d) => { setSvcStatus({ kind: d.ok === true ? 'ok' : 'err', text: String(d.message || '') }); return load() })
					.catch((err) => setSvcStatus({ kind: 'err', text: String(err && err.message !== undefined ? err.message : err) }))
					.then(() => setBusy(false))
			}

			const switchModel = (mid) => {
				setBusy(true)
				setSvcStatus(null)
				call('switchModel', { model: mid })
					.then((d) => { setSvcStatus({ kind: d.ok === true ? 'ok' : 'err', text: String(d.message || (d.ok === true ? '已切换。' : '切换失败')) }); return load() })
					.catch((err) => setSvcStatus({ kind: 'err', text: '切换失败：' + String(err && err.message !== undefined ? err.message : err) }))
					.then(() => setBusy(false))
			}

			const delVoice = () => {
				const id = form.voiceId
				if (confirmDelete !== id) { setConfirmDelete(id); return }
				setBusy(true)
				setStatus(null)
				call('deleteVoice', { voiceId: id })
					.then((d) => { setStatus({ kind: d.ok === true ? 'ok' : 'err', text: String(d.message || '') }); setConfirmDelete(null); return load() })
					.catch((err) => setStatus({ kind: 'err', text: String(err && err.message !== undefined ? err.message : err) }))
					.then(() => setBusy(false))
			}

			if (form === null) {
				return h('div', { className: 'gsvt' }, h('div', { className: 'status err' }, '加载中…'))
			}

			const online = data !== null && data.serviceOnline === true
			const voices = data !== null ? data.voices : []
			const voiceExists = voices.some((v) => v.id === form.voiceId)

			return h('div', { className: 'gsvt' },
				h('h3', null, '语音播报（GPT-SoVITS v2ProPlus）'),

				h('div', { className: 'row' },
					h('div', { className: 'sec' }, '语音服务'),
					h('div', { className: 'status ' + (online ? 'ok' : 'err') }, online ? '● 运行中（' + form.service.host + ':' + form.service.port + '）' : '● 未运行（合成/试听会失败，可点「启动服务」）'),
					Field('当前加载的 TTS 模型（GPU 上只驻留一个，点按钮切换）',
						h('div', { className: 'actions' },
							(data !== null && data.models ? Object.keys(data.models) : []).map((mid) => h('button', {
								key: mid,
								disabled: busy || (data.activeModel === mid),
								onClick: () => switchModel(mid)
							}, (data !== null && data.activeModel === mid ? '✓ ' : '') + (data.models[mid] ? data.models[mid].label : mid)))
						), true),
					Field('播放设备', h('select', {
						value: form.outputDevice,
						onChange: (e) => set({ outputDevice: e.target.value })
					},
						h('option', { value: '' }, '系统默认（跟随系统当前输出设备）'),
						(data !== null && Array.isArray(data.sinks) ? data.sinks : []).map((s) => h('option', { key: s.id, value: s.id }, s.label !== '' ? s.label + '（' + s.id + '）' : s.id))
					), true),
					h('div', { className: 'grid' },
						Field('TTS 服务 host', h('input', { value: form.service.host, onChange: (e) => setSvc({ host: e.target.value }) })),
						Field('TTS 服务 port', h('input', { value: form.service.port, onChange: (e) => setSvc({ port: e.target.value }) })),
						Field('conda 环境 python 路径', h('input', { className: 'mono', value: form.service.condaEnv, onChange: (e) => setSvc({ condaEnv: e.target.value }) }), true),
						Field('启动参数（python 之后整段命令；-c 配置由当前模型自动替换）', h('input', { className: 'mono', value: form.service.launchArgs, onChange: (e) => setSvc({ launchArgs: e.target.value }) }), true),
						Field('服务工作目录', h('input', { className: 'mono', value: form.service.workdir, onChange: (e) => setSvc({ workdir: e.target.value }) }), true)
					),
					h('div', { className: 'actions' },
						h('button', { disabled: busy, onClick: () => svcAction('startService') }, '启动服务'),
						h('button', { disabled: busy, onClick: () => svcAction('stopService') }, '停止服务'),
						h('button', { disabled: busy, onClick: () => svcAction('checkService') }, '检查状态')
					),
					h('div', { className: 'status ' + (svcStatus !== null ? svcStatus.kind : '') }, svcStatus !== null ? svcStatus.text : ''),
					h('div', { className: 'hint' }, '模型切换：服务运行时点模型按钮即热替换权重（立即生效、不占额外显存）；服务未运行时记住选择，下次「启动服务」加载。模型列表来自插件目录下的 config.json，可按 README 增删自己的微调模型。'),
					h('div', { className: 'hint' }, '启动方式：在服务目录下执行 nohup <conda 环境 python> <启动参数>（-c 自动按当前模型替换），pid 记录于 tmp/api_v2.pid，日志 tmp/api_v2.log。启动后加载模型约需 30~60 秒，请点「检查状态」确认（按钮下方会显示 pid 与 health 码）。'),
					h('div', { className: 'hint' }, '停止：在无沙箱环境执行（沙箱的 PID 命名空间隔离会让 kill 找不到宿主进程，旧版会误报"已发送停止信号"），按 pid 文件＋进程名（api_v2.py -a host -p port）双重定位，先 TERM、等 5 秒，仍存活再 KILL，并核实进程退出与端口关闭后才报告成功；成功即释放显存。')
				),

				h('div', { className: 'row' },
					h('div', { className: 'sec' }, '音色库'),
					Field('音色目录', h('input', { className: 'mono', value: form.voicesDir, onChange: (e) => set({ voicesDir: e.target.value }) })),
					h('div', { className: 'grid' },
						Field('句间停顿（毫秒；0=关）', h('input', {
							type: 'number', min: '0', max: '3000', step: '50',
							value: form.sentenceGapMs,
							onChange: (e) => set({ sentenceGapMs: e.target.value })
						})),
						Field('播报方式', h('select', {
							value: form.playbackMode,
							onChange: (e) => set({ playbackMode: e.target.value })
						},
							h('option', { value: 'parallel' }, '并行合成（多句同时合成，首句就绪即播，音质完整）'),
							h('option', { value: 'streaming' }, '流式合成（推荐：首字最快，边合成边播，质量略低）'),
							h('option', { value: 'serial' }, '串行合成（旧方式：逐句合成后整段播放）')
						))
					),
					h('div', { className: 'actions' },
						h('select', {
							value: form.voiceId,
							onChange: (e) => { set({ voiceId: e.target.value }); setConfirmDelete(null) }
						},
							voices.map((v) => h('option', { key: v.id, value: v.id }, v.name)),
							voiceExists === false ? h('option', { key: form.voiceId, value: form.voiceId }, form.voiceId + '（目录里没有这个文件）') : null
						),
						h('button', { disabled: busy, onClick: () => load() }, '刷新音色列表'),
						h('button', { className: 'primary', disabled: busy, onClick: save }, '保存音色选择'),
						confirmDelete === null
							? h('button', { className: 'danger', disabled: busy || form.voiceId === '', onClick: delVoice }, '删除当前')
							: h('button', { className: 'danger', disabled: busy, onClick: delVoice }, '再点一次确认删除 ' + confirmDelete)
					),
					h('div', { className: 'hint' }, '目录里每个 <名字>.wav（3~10 秒参考音频）即一个音色；同名 <名字>.txt 写这段音频的逐字文本（强烈建议，zero-shot 质量关键）。修改目录或选择后要「保存」才生效；删除是即时的。'),
					h('div', { className: 'hint' }, '句间停顿：按句号/问号/感叹号把播报文本拆成短句逐句合成，再插入固定静音（更自然）；实测模型自带标点停顿只有 0.2~0.6 秒且不稳定。建议 300~400。'),
					h('div', { className: 'hint' }, '播报方式：并行＝所有句子在后台同时合成，第一句合成完立即开播，其余句子在你听到第一句时继续合成——首字延迟≈第一句合成时间，音质与旧版完全一致（推荐）。流式＝每句请求 GPT-SoVITS 流式输出，音频块一到就播——首字延迟最低（约 0.3~0.5 秒），但流式档合成质量略低。串行＝旧方式，逐句合成、拼成整段后再播放，首字要等全部句子合成完。')
				),

				h('div', { className: 'row' },
					h('div', { className: 'sec' }, '情绪参考（voice_report 可选 emotion 参数 → 对应情绪的参考音频；智能体按汇报内容自选情绪）'),
					h('div', null,
						(data !== null && data.emotions !== null && typeof data.emotions === 'object' ? Object.keys(data.emotions) : []).map((k) => h('div', { className: 'emo-row', key: k },
							h('label', null, (data.emotions[k] !== undefined ? data.emotions[k] : k) + '（' + k + '）'),
							h('select', {
								value: form.emotionRefs !== undefined && form.emotionRefs[k] !== undefined ? form.emotionRefs[k] : '',
								onChange: (e) => setForm((f) => Object.assign({}, f, { emotionRefs: Object.assign({}, f.emotionRefs || {}, { [k]: e.target.value }) }))
							}, voices.map((v) => h('option', { key: v.id, value: v.id }, v.name))),
							h('button', { disabled: busy, onClick: () => previewEmotion(k) }, '试听')
						))
					),
					h('div', { className: 'status ' + (emoStatus !== null ? emoStatus.kind : '') }, emoStatus !== null ? emoStatus.text : ''),
					h('div', { className: 'hint' }, '原理：同一微调模型保音色，参考音频传情绪（与零样本换音色同一机制）。平静（calm）不在此表，走上方「音色库」选中的默认音色。每行「试听」＝固定测试文案＋该情绪参考合成播报。修改后需点「保存全部设置」才生效。')
				),

				h('div', { className: 'row' },
					h('div', { className: 'sec' }, '播报时机规范（注入智能体系统提示词，规定何时必须语音喊话）'),
					h('textarea', {
						value: form.notifyPolicy,
						placeholder: '留空则不注入规范，仅保留工具描述里的提示。',
						onChange: (e) => set({ notifyPolicy: e.target.value })
					}),
					h('div', { className: 'actions' },
						h('button', { disabled: busy, onClick: () => set({ notifyPolicy: data !== null ? data.defaultNotifyPolicy : '' }) }, '恢复默认'),
						h('button', { disabled: busy, onClick: save }, '保存')
					)
				),

				h('div', { className: 'row' },
					h('div', { className: 'sec' }, '播报角色人设（可保存多份；选中的注入汇报工具，智能体按选中人设口吻写汇报）'),
					h('div', { className: 'grid' },
						Field('当前人设', h('select', {
							value: form.characterId,
							onChange: (e) => { set({ characterId: e.target.value }); setConfirmDelete(null) }
						},
							form.characters.map((c) => h('option', { key: c.id, value: c.id }, c.id))
						)),
						Field('人设名称（可改；建议与音色同名方便配对）', h('input', {
							value: currentPersona(form).id,
							onChange: (e) => patchPersonaId(e.target.value)
						}))
					),
					Field('人设内容（角色设定文本）', h('textarea', {
						value: currentPersona(form).text,
						placeholder: '例如：你是青雀，仙舟「罗浮」的雀医生。说话懒洋洋慢吞吞，口头禅“容我想想……”……',
						onChange: (e) => patchPersonaText(e.target.value)
					})),
					h('div', { className: 'actions' },
						h('button', { disabled: busy, onClick: addPersona }, '＋ 新增人设'),
						form.characters.length <= 1
							? h('button', { disabled: true }, '删除当前（至少保留一份）')
							: (confirmDelete === 'persona:' + currentPersona(form).id
								? h('button', { className: 'danger', disabled: busy, onClick: deletePersona }, '再点一次确认删除 ' + currentPersona(form).id)
								: h('button', { className: 'danger', disabled: busy, onClick: deletePersona }, '删除当前')),
						h('button', { disabled: busy, onClick: () => patchPersonaText(data !== null ? data.defaultCharacter : '') }, '恢复默认'),
						h('button', { className: 'primary', disabled: busy, onClick: save }, '保存人设'),
						h('span', { className: 'hint' }, '建议为每个音色建一份同名（如 qingque-a）人设，切换音色时同步切换人设；保存后 voice_report 立即按选中人设口吻播报。')
					)
				),

				h('div', { className: 'actions' },
					h('button', { className: 'primary', disabled: busy, onClick: save }, '保存全部设置'),
					h('button', { disabled: busy, onClick: preview }, '试听当前配置'),
					status !== null ? h('span', { className: 'status ' + status.kind }, status.text) : null
				),
				h('div', { className: 'hint' }, '工作完成后，智能体调用 voice_report 工具，按角色设定口吻生成简短汇报，用所选音色合成（自动响度归一化到 -16 LUFS）并从本机默认音频设备播放。')
			)
		}

		function apply(ctx) {
			ctx.effect(() => {
				const tag = insertStyles()
				return () => {
					if (tag !== null) tag.remove()
				}
			}, 'tts-voice-report: settings styles')
			ctx.slots.inject('settings.section', () => ctx.slots.register({
				name: 'settings.section',
				id: 'tts-voice-report',
				order: 80,
				label: '语音播报'
			}, Page))
		}

		exports.inject = ['slots']
		exports.apply = apply
		return module.exports;
		//#endregion
	}
});
