/**
 * dsh-upgrade-guard — Client half.
 *
 * The page lives in a tab of the Plugins page (`plugins.tab`) and talks to the
 * Host half over the authenticated connection routes under `api/upgrade-guard/`.
 * It renders with the host theme tokens and its own copy, so it needs nothing
 * from other client packages.
 */
window.__ModuleLoader__.load({
  id: 'dsh-upgrade-guard',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useState } = React
    const h = React.createElement
    const ENDPOINT = 'api/upgrade-guard'
    const POLL_MS = 5000
    const chinese = typeof navigator === 'object' && /^zh/i.test(navigator.language || '')

    /** Pick one of the two copy variants. */
    const t = pair => (chinese ? pair.zh : pair.en)

    const COPY = {
      tab: { zh: '兼容性', en: 'Compatibility' },
      title: { zh: '兼容性守卫', en: 'Compatibility guard' },
      intro: {
        zh: '检查已安装插件是否接受某个 DSH 版本。更新前先预检：有冲突就先把插件关闭，更新后打开应用会自动复查并恢复已兼容的插件。',
        en: 'Check whether the installed plugins accept a DSH version. Pre-flight before updating: conflicting plugins are switched off first; after the update the app re-checks them and restores the compatible ones.',
      },
      runtime: { zh: '当前 DSH', en: 'Running DSH' },
      profile: { zh: '配置档', en: 'Profile' },
      target: { zh: '目标版本', en: 'Target version' },
      targetHint: {
        zh: '留空时使用当前运行版本；也可以填写即将更新的版本。',
        en: 'Leave empty to use the running version, or type the version you are about to update to.',
      },
      detect: { zh: '读取更新源', en: 'Read update feed' },
      check: { zh: '预检', en: 'Pre-flight' },
      checking: { zh: '检查中…', en: 'Checking…' },
      detecting: { zh: '读取中…', en: 'Reading…' },
      results: { zh: '预检结果', en: 'Pre-flight result' },
      noCheckYet: {
        zh: '还没有预检结果。填好目标版本后按「预检」，这里才会显示每个插件的结论。',
        en: 'No pre-flight yet. Fill in a target version and press 预检 (Pre-flight) to see a verdict per plugin.',
      },
      summary: { zh: '共 {total} 个插件：冲突 {conflict}，未知 {unknown}，已豁免 {exempted}，兼容 {compatible}，随 DSH 提供 {shipped}', en: '{total} plugins: {conflict} conflicting, {unknown} unknown, {exempted} exempted, {compatible} compatible, {shipped} shipped with DSH' },
      name: { zh: '插件', en: 'Plugin' },
      version: { zh: '版本', en: 'Version' },
      status: { zh: '结论', en: 'Verdict' },
      requirements: { zh: '未满足的要求', en: 'Unmet requirements' },
      selected: { zh: '已启用', en: 'Selected' },
      notSelected: { zh: '未启用', en: 'Not selected' },
      protected: { zh: '随 DSH 提供，不自动关闭', en: 'Shipped with DSH, never switched off' },
      protectedSelf: { zh: '本插件，不自动关闭', en: 'This plugin, never switched off' },
      quarantineNow: { zh: '关闭 {count} 个冲突插件', en: 'Switch off {count} conflicting plugins' },
      quarantineNone: { zh: '没有可关闭的冲突插件', en: 'Nothing to switch off' },
      quarantineNoneHint: {
        zh: '冲突的插件要么随 DSH 提供，要么并未启用，不需要预先关闭。换成即将更新的版本再预检，若出现第三方冲突，这里会变成可点击按钮。',
        en: 'The conflicting plugins either ship with DSH or are not enabled, so nothing needs to be switched off. Pre-flight against the version you are about to install: a third-party conflict turns this into a clickable button.',
      },
      quarantineHint: {
        zh: '只关闭第三方插件组合包；随 DSH 提供的包会被跳过。恢复时请回到本页。',
        en: 'Only third-party bundles are switched off; packages shipped with DSH are skipped. Restore them from this page.',
      },
      quarantined: { zh: '已关闭的插件', en: 'Switched-off plugins' },
      noQuarantine: { zh: '没有因兼容性而关闭的插件。', en: 'No plugin is switched off because of compatibility.' },
      shippedNote: {
        zh: '随 DSH 安装一起替换，按当前运行版本判定，无需处理。',
        en: 'Replaced together with the DSH installation; judged against the running version, nothing to do.',
      },
      restore: { zh: '恢复', en: 'Restore' },
      notices: { zh: '最近记录', en: 'Recent events' },
      noNotices: { zh: '暂无记录。', en: 'Nothing recorded yet.' },
      feed: { zh: '桌面更新源', en: 'Desktop update feed' },
      feedMissing: { zh: '未找到桌面更新配置，请手动填写版本。', en: 'No desktop update config found; type the version instead.' },
      candidates: { zh: '候选版本', en: 'Candidates' },
      manual: { zh: '手动', en: 'manual' },
      runtimeSource: { zh: '当前版本', en: 'running version' },
      unknownNote: {
        zh: '未声明 DSH 版本要求的插件无法证明兼容，因此不会被自动关闭。',
        en: 'Plugins that declare no DSH requirement cannot be proven compatible, so they are never switched off automatically.',
      },
      failed: { zh: '操作失败', en: 'Action failed' },
      reload: { zh: '刷新', en: 'Refresh' },
      checkedAt: { zh: '对 {target} · 在 {time} 检查', en: 'for {target} · checked {time}' },
      staleHint: {
        zh: '目标已改为 {target}，但下表还是上一次预检的结果——按「预检」重新检查。',
        en: 'The target is now {target} but the table below still holds the previous result; press 预检 (Pre-flight) again.',
      },
      todoChip: { zh: '未声明要求 {count}', en: 'No requirement {count}' },
      disabledConflictNote: {
        zh: '{count} 个冲突插件当前未启用：它们不会被关闭，启用前请先重新预检。',
        en: '{count} conflicting plugins are not enabled: they stay as they are, and enabling one later needs a fresh pre-flight.',
      },
      undeclaredNote: {
        zh: '{count} 个插件没有声明 DSH 版本要求：无法证明兼容，也不会被自动关闭。升级后若 DSH 给出插件告警，先查这几个。',
        en: '{count} plugins declare no DSH requirement: compatibility cannot be proven and the guard never switches them off. If DSH warns about a plugin after an update, check these first.',
      },
      newPlugins: {
        zh: '自上次检查以来新安装：{names}（已按当前目标版本判定）',
        en: 'Installed since the last check: {names} (judged against the current target)',
      },
      statuses: {
        compatible: { zh: '兼容', en: 'Compatible' },
        unknown: { zh: '未知', en: 'Unknown' },
        conflict: { zh: '冲突', en: 'Conflict' },
        exempted: { zh: '已豁免', en: 'Exempted' },
        missing: { zh: '未安装', en: 'Missing' },
        invalid: { zh: '清单异常', en: 'Bad manifest' },
        shipped: { zh: '随 DSH 提供', en: 'Ships with DSH' },
      },
      reasons: {
        protected: { zh: '随 DSH 提供，不自动关闭', en: 'shipped with DSH' },
        'not-selected': { zh: '未启用，无需关闭', en: 'not selected' },
        'not-a-conflict': { zh: '并不冲突', en: 'not a conflict' },
        'not-installed': { zh: '未安装', en: 'not installed' },
        'manager-error': { zh: '插件管理器报错', en: 'plugin manager error' },
        'not-quarantined': { zh: '不在已关闭列表中', en: 'not in the switched-off list' },
      },
    }

    /** Replace `{name}` placeholders. */
    function format(template, values) {
      return template.replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(values, key) ? String(values[key]) : whole))
    }

    /** Call one guard route. */
    async function call(path, body) {
      const response = await fetch(new URL(`${ENDPOINT}/${path}`, document.baseURI), {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await response.text()
      let payload = null
      try { payload = JSON.parse(text) } catch { payload = null }
      if (!response.ok) {
        const detail = payload?.error ?? (text === '' ? `HTTP ${response.status}` : `HTTP ${response.status}: ${text.slice(0, 300)}`)
        throw new Error(payload?.code === undefined ? detail : `${detail} [${payload.code}]`)
      }
      return payload
    }

    const COLORS = {
      compatible: 'var(--dsw-alias-state-success-primary)',
      unknown: 'var(--dsw-alias-state-warn-primary)',
      conflict: 'var(--dsw-alias-state-error-primary)',
      exempted: 'var(--dsw-alias-brand-primary)',
      missing: 'var(--dsw-alias-label-secondary)',
      invalid: 'var(--dsw-alias-state-error-primary)',
      shipped: 'var(--dsw-alias-label-secondary)',
    }

    const S = {
      page: { padding: '20px 24px 40px', maxWidth: '920px', color: 'var(--dsw-alias-label-primary)', fontSize: '13px', lineHeight: 1.6 },
      title: { fontSize: '18px', fontWeight: 600, margin: '0 0 6px' },
      intro: { margin: '0 0 16px', color: 'var(--dsw-alias-label-secondary)' },
      card: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '12px', background: 'var(--dsw-alias-bg-layer-1)', padding: '14px 16px', marginBottom: '14px' },
      cardTitle: { fontSize: '13px', fontWeight: 600, margin: '0 0 10px' },
      row: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      meta: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
      input: {
        flex: '1 1 200px', minWidth: '160px', padding: '6px 10px', borderRadius: '8px', fontSize: '13px',
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
      },
      primary: {
        padding: '6px 14px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontSize: '13px',
        background: 'var(--dsw-alias-brand-primary)', color: '#fff',
      },
      secondary: {
        padding: '6px 14px', borderRadius: '8px', cursor: 'pointer', fontSize: '13px',
        background: 'transparent', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l2)',
      },
      disabled: { opacity: 0.5, cursor: 'not-allowed' },
      table: { width: '100%', borderCollapse: 'collapse' },
      th: { textAlign: 'left', fontSize: '12px', fontWeight: 500, color: 'var(--dsw-alias-label-secondary)', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-l1)' },
      td: { padding: '8px', borderBottom: '1px solid var(--dsw-alias-border-l1)', verticalAlign: 'top' },
      chip: { display: 'inline-block', padding: '1px 8px', borderRadius: '999px', fontSize: '12px', border: '1px solid currentColor' },
      tag: { display: 'inline-block', padding: '0 6px', borderRadius: '6px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', border: '1px solid var(--dsw-alias-border-l1)' },
      error: { color: 'var(--dsw-alias-state-error-primary)', margin: '0 0 12px' },
      list: { margin: 0, padding: 0, listStyle: 'none' },
      listItem: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '6px 0', borderBottom: '1px solid var(--dsw-alias-border-l1)' },
      notice: { display: 'flex', gap: '8px', padding: '4px 0' },
      code: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-all' },
    }

    /** A small status chip. */
    function StatusChip({ status }) {
      const copy = COPY.statuses[status] ?? COPY.statuses.unknown
      return h('span', { style: { ...S.chip, color: COLORS[status] ?? S.chip.color } }, t(copy))
    }

    /** One plugin row of the result table. */
    function ResultRow({ row, self }) {
      const unmet = Object.entries(row.requirements ?? {})
      return h('tr', null,
        h('td', { style: S.td },
          h('div', null, row.name),
          h('div', { style: { display: 'flex', gap: '6px', marginTop: '2px', flexWrap: 'wrap' } },
            h('span', { style: S.tag }, t(row.selected ? COPY.selected : COPY.notSelected)),
            row.protected
              ? h('span', { style: S.tag }, t(row.name === self ? COPY.protectedSelf : COPY.protected))
              : null),
        ),
        h('td', { style: { ...S.td, whiteSpace: 'nowrap' } }, row.version ?? '—'),
        h('td', { style: S.td }, h(StatusChip, { status: row.status })),
        h('td', { style: S.td },
          row.status === 'shipped'
            ? h('span', { style: S.meta }, t(COPY.shippedNote))
            : unmet.length === 0
              ? h('span', { style: S.meta }, row.error ?? '—')
              : h('span', { style: S.code }, unmet.map(([key, range]) => `${key}: ${range}`).join(' · ')),
        ),
      )
    }

    /** The Plugins-page tab. */
    function CompatGuardTab() {
      const [data, setData] = useState(null)
      const [draft, setDraft] = useState('')
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [detected, setDetected] = useState(null)

      const refresh = useCallback(async () => {
        const snapshot = await call('state')
        setData(snapshot)
        setDraft(current => (current === '' ? snapshot.target.value : current))
        return snapshot
      }, [])

      useEffect(() => {
        let live = true
        refresh().catch((failure) => { if (live) setError(failure.message) })
        return () => { live = false }
      }, [refresh])

      // A plugin installed from anywhere else (another tab, the market, a CLI)
      // must show up without the user remembering to press Refresh, so poll the
      // Host snapshot while the tab is on screen and revalidate on focus.
      useEffect(() => {
        let live = true
        const tick = () => {
          if (!live || document.visibilityState === 'hidden') return
          refresh().then(() => { if (live) setError('') }).catch(() => {})
        }
        const timer = setInterval(tick, POLL_MS)
        const onVisible = () => { if (document.visibilityState === 'visible') tick() }
        document.addEventListener('visibilitychange', onVisible)
        window.addEventListener('focus', tick)
        return () => {
          live = false
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
          window.removeEventListener('focus', tick)
        }
      }, [refresh])

      const run = useCallback(async (label, work) => {
        setBusy(label)
        setError('')
        try {
          await work()
          await refresh()
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy('')
        }
      }, [refresh])

      const evaluation = data?.evaluation
      const rows = useMemo(() => {
        if (evaluation === undefined || evaluation === null || !Array.isArray(evaluation.results)) return []
        const order = { conflict: 0, invalid: 1, missing: 2, unknown: 3, exempted: 4, shipped: 5, compatible: 6 }
        return [...evaluation.results].sort((left, right) => (order[left.status] ?? 9) - (order[right.status] ?? 9))
      }, [evaluation])

      const actionable = useMemo(
        () => (evaluation?.results ?? []).filter(row => row.status === 'conflict' && row.selected && !row.protected),
        [evaluation],
      )
      const disabledConflicts = useMemo(
        () => (evaluation?.results ?? []).filter(row => row.status === 'conflict' && !row.selected && !row.protected).length,
        [evaluation],
      )
      const summary = evaluation?.summary ?? { total: 0, conflict: 0, unknown: 0, exempted: 0, compatible: 0, shipped: 0 }

      /*
       * The table is whatever the last request produced. When the box holds a
       * different version, say so — otherwise a typed-but-unchecked target reads
       * as if it had been checked.
       */
      const effectiveDraft = draft.trim() === '' ? (data?.runtime?.version ?? '') : draft.trim()
      const stale = evaluation !== undefined && evaluation !== null
        && typeof evaluation.target === 'string' && effectiveDraft !== '' && effectiveDraft !== evaluation.target

      /* Reading the feed only fills the target box; the verdict waits for 预检. */
      const onDetect = () => run('detect', async () => {
        const result = await call('detect', {})
        setDetected(result)
        const first = result?.candidates?.[0]
        if (first !== undefined) setDraft(first.version)
      })

      const onCheck = () => run('check', async () => {
        await call('check', { target: draft })
      })

      const onQuarantine = () => run('quarantine', async () => {
        await call('quarantine', { target: draft, names: actionable.map(row => row.name) })
      })

      const onRestore = name => run(`restore:${name}`, async () => {
        await call('restore', { names: [name] })
      })

      if (data === null) {
        return h('div', { style: S.page },
          error === ''
            ? h('p', { style: S.meta }, t(COPY.checking))
            : h('p', { style: S.error }, `${t(COPY.failed)}：${error}`),
        )
      }

      const desktop = data.desktop ?? {}
      return h('div', { style: S.page },
        h('h2', { style: S.title }, t(COPY.title)),
        h('p', { style: S.intro }, t(COPY.intro)),
        error === '' ? null : h('p', { style: S.error }, `${t(COPY.failed)}：${error}`),

        h('div', { style: S.card },
          h('div', { style: S.row },
            h('span', { style: S.meta }, `${t(COPY.runtime)} ${data.runtime.version}`),
            h('span', { style: S.meta }, `${t(COPY.profile)} ${data.profile.name}`),
            desktop.appVersion === undefined ? null : h('span', { style: S.meta }, `Desktop ${desktop.appVersion}`),
            h('span', { style: S.tag }, data.managerAvailable ? 'pluginManager ✓' : 'pluginManager ✗'),
          ),
          desktop.feedUrl === undefined
            ? h('p', { style: { ...S.meta, marginBottom: 0 } }, t(COPY.feedMissing))
            : h('p', { style: { ...S.meta, marginBottom: 0 } }, `${t(COPY.feed)}：${desktop.feedUrl}`),
        ),

        h('div', { style: S.card },
          h('p', { style: S.cardTitle }, t(COPY.target)),
          h('div', { style: S.row },
            h('input', {
              style: S.input,
              value: draft,
              placeholder: data.runtime.version,
              spellCheck: false,
              onChange: event => setDraft(event.target.value),
            }),
            h('button', { style: busy === '' ? S.secondary : { ...S.secondary, ...S.disabled }, disabled: busy !== '', onClick: onDetect },
              busy === 'detect' ? t(COPY.detecting) : t(COPY.detect)),
            h('button', { style: busy === '' ? S.primary : { ...S.primary, ...S.disabled }, disabled: busy !== '', onClick: onCheck },
              busy === 'check' ? t(COPY.checking) : t(COPY.check)),
          ),
          h('p', { style: { ...S.meta, marginBottom: 0 } }, t(COPY.targetHint)),
          detected === null ? null : h('div', { style: { marginTop: '8px' } },
            (detected.candidates ?? []).length === 0
              ? h('p', { style: { ...S.meta, marginBottom: 0 } }, (detected.errors ?? []).map(item => `${item.source}: ${item.message}`).join(' · ') || '—')
              : h('div', null,
                h('span', { style: S.meta }, `${t(COPY.candidates)}：`),
                ...(detected.candidates ?? []).map(candidate => h('button', {
                  key: `${candidate.source}:${candidate.version}`,
                  style: { ...S.tag, marginRight: '6px', cursor: 'pointer', background: 'transparent' },
                  onClick: () => setDraft(candidate.version),
                }, `${candidate.version} · ${candidate.source}`)),
              ),
          ),
        ),

        h('div', { style: S.card },
          h('div', { style: S.row },
            h('p', { style: { ...S.cardTitle, margin: 0 } }, t(COPY.results)),
            evaluation === null || evaluation === undefined
              ? null
              : h('span', { style: S.meta }, format(t(COPY.summary), summary)),
            evaluation?.at === undefined || evaluation.at === null
              ? null
              : h('span', { style: { ...S.meta, opacity: 0.7 } },
                  ` · ${format(t(COPY.checkedAt), { target: evaluation.target ?? '—', time: new Date(evaluation.at).toLocaleTimeString() })}`),
            h('span', { style: { flex: 1 } }),
            (summary.undeclared ?? 0) === 0
              ? null
              : h('span', {
                  style: {
                    padding: '2px 8px', borderRadius: '999px', fontSize: '12px',
                    color: 'var(--dsw-alias-state-warn-primary)', border: '1px solid var(--dsw-alias-state-warn-primary)',
                  },
                }, format(t(COPY.todoChip), { count: summary.undeclared })),
            h('button', {
              style: actionable.length === 0 || busy !== '' ? { ...S.primary, ...S.disabled } : S.primary,
              disabled: actionable.length === 0 || busy !== '',
              title: actionable.length === 0 ? t(COPY.quarantineNoneHint) : undefined,
              onClick: onQuarantine,
            }, actionable.length === 0 ? t(COPY.quarantineNone) : format(t(COPY.quarantineNow), { count: actionable.length })),
          ),
          h('p', { style: { ...S.meta, margin: '4px 0 10px' } }, `${t(COPY.quarantineHint)} ${t(COPY.unknownNote)}`),
          stale
            ? h('p', { style: { ...S.meta, margin: '0 0 10px', color: 'var(--dsw-alias-state-warn-primary)' } },
                format(t(COPY.staleHint), { target: effectiveDraft }))
            : null,
          (summary.undeclared ?? 0) === 0
            ? null
            : h('p', { style: { ...S.meta, margin: '0 0 10px', color: 'var(--dsw-alias-state-warn-primary)' } },
                format(t(COPY.undeclaredNote), { count: summary.undeclared })),
          disabledConflicts > 0
            ? h('p', { style: { ...S.meta, margin: '0 0 10px' } },
                format(t(COPY.disabledConflictNote), { count: disabledConflicts }))
            : null,
          actionable.length > 0 || (summary.conflict ?? 0) === 0 || disabledConflicts > 0
            ? null
            : h('p', { style: { ...S.meta, margin: '0 0 10px' } }, t(COPY.quarantineNoneHint)),
          Array.isArray(evaluation?.added) && evaluation.added.length > 0
            ? h('p', { style: { ...S.meta, margin: '0 0 10px', color: 'var(--dsw-alias-brand-primary)' } },
                format(t(COPY.newPlugins), { names: evaluation.added.join('、') }))
            : null,
          rows.length === 0
            ? h('p', { style: S.meta },
                evaluation === null || evaluation === undefined ? t(COPY.noCheckYet) : '—')
            : h('table', { style: S.table },
              h('thead', null, h('tr', null,
                h('th', { style: S.th }, t(COPY.name)),
                h('th', { style: S.th }, t(COPY.version)),
                h('th', { style: S.th }, t(COPY.status)),
                h('th', { style: S.th }, t(COPY.requirements)),
              )),
              h('tbody', null, rows.map(row => h(ResultRow, { key: row.name, row, self: data.protection?.self }))),
            ),
        ),

        h('div', { style: S.card },
          h('p', { style: S.cardTitle }, t(COPY.quarantined)),
          (data.quarantine ?? []).length === 0
            ? h('p', { style: { ...S.meta, marginBottom: 0 } }, t(COPY.noQuarantine))
            : h('ul', { style: S.list }, ...(data.quarantine ?? []).map(record => h('li', { key: record.name, style: S.listItem },
              h('div', null,
                h('div', null, `${record.name}${record.version === null ? '' : `@${record.version}`}`),
                h('div', { style: S.code }, Object.entries(record.requirements ?? {}).map(([key, range]) => `${key}: ${range}`).join(' · ')),
              ),
              h('button', {
                style: busy === '' ? S.secondary : { ...S.secondary, ...S.disabled },
                disabled: busy !== '',
                onClick: () => onRestore(record.name),
              }, busy === `restore:${record.name}` ? t(COPY.checking) : t(COPY.restore)),
            ))),
        ),

        h('div', { style: S.card },
          h('p', { style: S.cardTitle }, t(COPY.notices)),
          (data.notices ?? []).length === 0
            ? h('p', { style: { ...S.meta, marginBottom: 0 } }, t(COPY.noNotices))
            : h('div', null, ...(data.notices ?? []).slice().reverse().map((notice, index) => h('div', {
              key: `${notice.at}:${index}`,
              style: S.notice,
            },
            h('span', { style: { ...S.meta, whiteSpace: 'nowrap' } }, notice.at.replace('T', ' ').slice(5, 19)),
            h('span', { style: notice.level === 'warn' ? { color: 'var(--dsw-alias-state-warn-primary)' } : undefined }, notice.message),
            ))),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.tab', () => ctx.slots.register({
          name: 'plugins.tab',
          id: 'upgrade-guard',
          order: 20,
          label: () => t(COPY.tab),
        }, CompatGuardTab))
      },
    }
  },
})
