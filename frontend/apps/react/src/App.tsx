import type { DataManifest } from './native'
import { BookOpen, Calculator, Cat, Layers3, RefreshCw, Settings2, Shield, Sparkles, Swords, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { getDataManifest } from './native'
import { routes } from '@/routes'
import { useGlobalStore } from '@/store/globalStore'
import { TraitsPage } from './pages/TraitsPage'
import { AugmentMaterialDefs } from './components/game/AugmentMaterialDefs'
import { AssetImage, StatePanel } from './components/common'
import { formatSourceTime, sourceLabel } from './utils/presentation'
import { LookupCrossCheckSummary } from './components/common/SourceStamp'
import { PublicReferencePanel } from './components/common/PublicReferencePanel'
import './kimi.css'

const icons = [Layers3, Shield, Swords, Sparkles, BookOpen]
const solverUrl = 'https://hezo17.pages.dev/#solver'
const tabs = [...routes.map(tab => ({ ...tab, label: tab.value === 'augments' ? '强化' : tab.label })), { value: 'traits', label: '羁绊', content: <TraitsPage /> }]
export default function App() {
  const [activeTab, setActiveTab] = useState(() => { const saved = localStorage.getItem('kimi-tab'); return tabs.some(tab => tab.value === saved) ? saved! : 'comps' })
  const [visited, setVisited] = useState(() => new Set([activeTab]))
  const [settings, setSettings] = useState(false)
  const [manifest, setManifest] = useState<DataManifest>({})
  const [manifestError, setManifestError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [message, setMessage] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const settingsTrigger = useRef<HTMLButtonElement>(null)
  const loading = useGlobalStore(s => s.loading)
  const error = useGlobalStore(s => s.error)
  const sources = useGlobalStore(s => s.sourceCounts)
  const snapshot = useGlobalStore(s => s.snapshot)
  const snapshotStatus = useGlobalStore(s => s.snapshotStatus)
  const qualification = useGlobalStore(s => s.qualification)
  const ready = snapshotStatus === 'ready' && snapshot !== null
  const qualificationMode = String(qualification)
  const displayOnly = qualificationMode === 'unauthorized' || qualificationMode === 'loose' || qualificationMode === 'displayOnly' || (ready && (snapshot?.qualification as { status?: string } | undefined)?.status === 'loose')
  const qualificationOnly = displayOnly
  // 显示态与资格态分离；业务版本、计数和时间仍取同一个内存 handle。
  // 资格原因不是读取异常，不能进入错误面板。
  const readError = qualification === 'ok' && !qualificationOnly && Boolean(error)
  const readErrorDescription = readError
    ? String(error).replace(/\b(?:NO|ELIGIBILITY)_[A-Z0-9_]+\b/g, '资格核验未通过')
    : ''
  const dataManifest: DataManifest = ready ? snapshot.manifest as DataManifest : {}
  const retry = useGlobalStore(s => s.initGlobalStore)
  const readManifest = useCallback(async () => {
    try { setManifest(await getDataManifest()); setManifestError('') }
    catch (error) { setManifestError(error instanceof Error ? error.message : String(error)) }
  }, [])
  useEffect(() => {
    void readManifest()
    const onSync = (event: Event) => {
      const result = (event as CustomEvent<{ changed?: boolean, message?: string }>).detail
      setRefreshing(false)
      void readManifest()
      if (result?.changed) window.location.reload()
      else setMessage(result?.message || '同步已结束，本次未替换本地数据。')
    }
    window.addEventListener('kimi-sync-finished', onSync)
    return () => window.removeEventListener('kimi-sync-finished', onSync)
  }, [readManifest])
  useEffect(() => { if (settings) { dialog.current?.showModal(); void readManifest() } }, [settings, readManifest])
  const closeSettings = () => { dialog.current?.close(); setSettings(false); settingsTrigger.current?.focus() }
  const choose = (value: string) => { setActiveTab(value); localStorage.setItem('kimi-tab', value); setVisited(previous => new Set([...previous, value])) }
  const openSolver = () => {
    if (window.Kimi?.openExternal) window.Kimi.openExternal(solverUrl)
    else window.open(solverUrl, '_blank', 'noopener,noreferrer')
  }
  const refresh = () => {
    setMessage('')
    if (!window.Kimi) { window.location.reload(); return }
    setRefreshing(true)
    try { window.Kimi.syncData() }
    catch (error) { setRefreshing(false); setMessage(error instanceof Error ? error.message : String(error)) }
  }
  const version = window.Kimi?.getVersion?.() || '1.3.0'
  const count = Object.values(sources).reduce((total, count) => total + count, 0)
  const time = ready ? formatSourceTime(dataManifest.sourceUpdatedAt, dataManifest.fetchedAt, dataManifest.sourceTimeRole) : '尚无已核快照'
  return <div className="kimi-app">
    <AugmentMaterialDefs />
    <header className="kimi-header"><div className="kimi-brand"><AssetImage src="./art/hachimi.webp" alt="哈基米" className="kimi-avatar" /><div><h1>tft基米助手</h1></div></div><button ref={settingsTrigger} type="button" className="kimi-icon-button" onClick={() => setSettings(true)} aria-label="设置与数据更新"><Settings2 size={20} aria-hidden="true" /></button></header>
    <div className="kimi-status-strip" aria-description={displayOnly ? '只读数据：未通过资格核对' : undefined}><span className="kimi-season">{ready ? displayOnly ? '只读展示 · 未通过资格核对' : 'S19 · 正式服' : loading ? '正在核验数据包' : '无合格数据包'}</span><span>{ready ? count : '—'} 套阵容</span><span className="kimi-updated">{!ready && loading ? '载入并核验本地数据…' : time}</span></div>
    <main className="kimi-main">{ready ? <>
      {readError && <StatePanel kind="partial" title="数据读取异常" description={`${readErrorDescription}；当前仍显示 ${snapshot.identity.version} 的启动内容。`} actionLabel="重新读取数据" onAction={() => { void retry() }} />}
      {tabs.map(tab => visited.has(tab.value) && <section key={tab.value} className="kimi-page" aria-label={tab.label} style={{ display: activeTab === tab.value ? 'flex' : 'none' }} inert={activeTab !== tab.value}>{tab.content}</section>)}
    </> : loading ? (
      <StatePanel kind="loading" title="正在核验本地数据" />
    ) : (
      <>
        <StatePanel kind={readError ? 'error' : 'empty'} title={readError ? '数据读取异常' : '暂无可用的合格数据包'}
          description={readError ? readErrorDescription : '请检查网络后重试，或在设置中检查并同步数据。'}
          actionLabel="重新读取数据" onAction={() => { void retry() }} />
        {activeTab === 'comps' && <PublicReferencePanel />}
      </>
    )}</main>
    <nav className="kimi-nav" aria-label="主要功能">
      {tabs.map((tab, index) => {
        const Icon = icons[index]!
        const active = activeTab === tab.value
        return <Fragment key={tab.value}>
          <button type="button" aria-current={active ? 'page' : undefined} onClick={() => choose(tab.value)}>
            <Icon size={21} strokeWidth={active ? 2.2 : 1.6} aria-hidden="true" /><span>{tab.label}</span>
          </button>
          {tab.value === 'items' && <button type="button" onClick={openSolver}>
            <Calculator size={21} strokeWidth={1.6} aria-hidden="true" /><span>求解器</span>
          </button>}
        </Fragment>
      })}
    </nav>
    {settings && <dialog className="kimi-settings" ref={dialog} aria-labelledby="kimi-settings-title" onCancel={event => { event.preventDefault(); closeSettings() }} onClick={event => { if (event.target === event.currentTarget) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeSettings() } }}>
      <div className="kimi-sheet-heading"><div><p className="km-eyebrow">数据与偏好</p><h2 id="kimi-settings-title">你的基米助手</h2></div><button type="button" className="kimi-icon-button" onClick={closeSettings} aria-label="关闭设置" autoFocus><X size={20} aria-hidden="true" /></button></div>
      <section className="km-settings-section" aria-label="本地数据"><h3>当前数据包</h3><p className="kimi-settings-copy">启动集合核验后才显示正式数据；详情按同一包身份延迟核验。源站推荐与战绩统计分别展示，缺失数据保留空项。</p><dl className="kimi-data-card"><dt>内存快照版本</dt><dd>{ready ? snapshot.identity.version : '无已核内存快照'}</dd><dt>包 SHA-256</dt><dd style={{ overflowWrap: 'anywhere' }}>{ready ? snapshot.identity.bundleSha256 : '—'}</dd><dt>更新时间</dt><dd>{time}</dd><dt>阵容来源</dt><dd>{ready && Object.entries(sources).length ? Object.entries(sources).map(([source, count]) => <span key={source}>{sourceLabel(source)} · {count} 套<br /></span>) : '来源待标注'}</dd><dt>抓取周期</dt><dd>{typeof dataManifest.refreshHours === 'number' ? `每 ${dataManifest.refreshHours} 小时` : '周期待标注'}</dd><dt>运行状态（非资格证明）</dt><dd>{manifest.runtime?.available === false ? /^(?:NO|ELIGIBILITY)_[A-Z0-9_]+$/.test(manifest.runtime.reason || '') ? '资格核验未通过' : manifest.runtime.reason || '资格核验未通过' : manifest.runtime?.available === true ? `原生选择：${manifest.runtime.selected || '未披露'}` : '未提供原生运行状态'}</dd></dl>
        {manifestError && !qualificationOnly && <StatePanel kind="partial" title="数据读取异常" description={manifestError} actionLabel="重新读取数据包信息" onAction={() => { void readManifest() }} />}
        <LookupCrossCheckSummary snapshot={ready ? snapshot : null} />
        {!ready && !loading && <p className="kimi-settings-copy">当前没有合格正式 S19 数据</p>}
        <button type="button" className="kimi-primary" disabled={refreshing} onClick={refresh}><RefreshCw size={18} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />{refreshing ? '校验并同步中…' : '检查并同步数据'}</button>{message && <p role="status" className="kimi-sync-message">{message}</p>}
      </section>
      <section className="km-settings-section kimi-help-card" aria-label="阵容悬浮窗"><Cat size={24} aria-hidden="true" /><div><h3>边玩边看</h3><p>阵容详情 →「悬浮查看」。首次使用开启「显示在其他应用上层」，支持拖动、缩放、透明度与猫咪悬浮球。</p></div></section>
      <section className="km-settings-section" aria-label="版本与更新"><div className="kimi-update-card"><div><h3>版本与更新</h3><p>App {version}</p></div><button type="button" className="km-button" onClick={() => { if (window.Kimi) window.Kimi.checkUpdate(); else setMessage('应用更新由 Android 安装包提供。') }}>检查更新</button></div></section>
      <section className="km-settings-section kimi-feedback-card" aria-label="问题反馈与建议"><h3>问题反馈与建议</h3><p>数据、体验或功能想法，在这里一起把助手做得更好。</p><div className="kimi-feedback-links"><a href="https://github.com/9agj/tft-kimi-assistant/issues/new?template=bug_report.yml" target="_blank" rel="noreferrer">提交 Bug</a><a href="https://github.com/9agj/tft-kimi-assistant/issues/new?template=feature_request.yml" target="_blank" rel="noreferrer">功能建议</a><a href="https://github.com/9agj/tft-kimi-assistant/issues" target="_blank" rel="noreferrer">全部反馈</a></div></section>
      <p className="kimi-footnote">数据来自各页标注的来源，评级和统计口径保持独立。时间按当前设备时区显示。</p>
    </dialog>}
  </div>
}
