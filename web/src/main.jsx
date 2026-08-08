import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, AlertTriangle, Archive, ArrowDownToLine, BarChart3, BadgeCheck, Check, ChevronDown, CircleHelp,
  Clipboard, CloudDownload, Download, ExternalLink, FileDown, FolderOpen, Gauge,
  History, Inbox, Link2, ListFilter, LoaderCircle, MoreHorizontal, Pause, Play,
  Plus, RefreshCw, Search, Settings, ShieldCheck, SlidersHorizontal, Sparkles,
  Trash2, Upload, X, Zap,
} from 'lucide-react';
import './styles.css';
import './overrides.css';

const FILTERS = [
  { key: 'all', label: '全部任务' },
  { key: 'downloading', label: '进行中' },
  { key: 'queued', label: '等待中' },
  { key: 'completed', label: '已完成' },
  { key: 'failed', label: '需要处理' },
];

const PLATFORM_COLORS = {
  TikTok: ['#1e2730', '#4ed4b2'], YouTube: ['#3a1d22', '#ff6a5e'], Instagram: ['#2e2332', '#ed8cc8'], 抖音: ['#152c32', '#62e1e0'],
};

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `请求失败 ${response.status}`);
  return response.status === 204 ? null : response.json();
}

function App() {
  const [tasks, setTasks] = useState([]);
  const [stats, setStats] = useState({ total: 0, active: 0, waiting: 0, completed: 0, failed: 0 });
  const [health, setHealth] = useState({ ytDlp: false, ffmpeg: true });
  const [input, setInput] = useState('');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [settings, setSettings] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const fileInputRef = useRef(null);

  const refresh = async () => {
    try {
      const [queue, ready, prefs] = await Promise.all([api('/api/tasks'), api('/api/health'), api('/api/settings')]);
      setTasks(queue.tasks); setStats(queue.stats); setHealth(ready); setSettings(prefs);
      if (!prefs.hasCompletedOnboarding && queue.tasks.length === 0) setShowOnboarding(true);
      if (!selectedId && queue.tasks[0]) setSelectedId(queue.tasks[0].id);
    } catch (error) { setNotice({ type: 'error', text: error.message }); }
  };
  useEffect(() => { refresh(); const timer = setInterval(refresh, 1200); return () => clearInterval(timer); }, []);
  useEffect(() => { if (notice) { const timer = setTimeout(() => setNotice(null), 4200); return () => clearTimeout(timer); } }, [notice]);

  const visibleTasks = useMemo(() => tasks.filter((task) => {
    const matchesFilter = filter === 'all' || (filter === 'failed' ? ['failed', 'canceled'].includes(task.status) : filter === task.status);
    const q = search.trim().toLowerCase();
    return matchesFilter && (!q || `${task.title} ${task.author} ${task.url}`.toLowerCase().includes(q));
  }), [tasks, filter, search]);
  const selected = visibleTasks.find((task) => task.id === selectedId) || visibleTasks[0] || tasks.find((task) => task.id === selectedId);

  const importLinks = async (analyze = true) => {
    if (!input.trim()) { setNotice({ type: 'error', text: '先粘贴至少一个视频链接' }); return; }
    try {
      const result = await api('/api/tasks/import', { method: 'POST', body: JSON.stringify({ input, analyze }) });
      setInput(''); setTasks(result.tasks); setStats(result.stats);
      if (result.added[0]) setSelectedId(result.added[0].id);
      setNotice({ type: result.invalid ? 'error' : 'success', text: `已加入 ${result.added.length} 个任务${result.skipped ? `，跳过 ${result.skipped} 个重复链接` : ''}${result.invalid ? `，忽略 ${result.invalid} 个无效链接` : ''}` });
    } catch (error) { setNotice({ type: 'error', text: error.message }); }
  };
  const action = async (id, name) => {
    try { await api(`/api/tasks/${id}/action`, { method: 'POST', body: JSON.stringify({ action: name }) }); await refresh(); } catch (error) { setNotice({ type: 'error', text: error.message }); }
  };
  const startAll = async () => { try { const result = await api('/api/tasks/start-all', { method: 'POST' }); setNotice({ type: 'success', text: `已启动 ${result.started} 个任务` }); await refresh(); } catch (error) { setNotice({ type: 'error', text: error.message }); } };
  const remove = async (id) => { try { await api(`/api/tasks/${id}`, { method: 'DELETE' }); if (selectedId === id) setSelectedId(null); await refresh(); } catch (error) { setNotice({ type: 'error', text: error.message }); } };
  const toggleSelected = (id) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const removeSelected = async () => {
    const ids = [...selectedIds];
    if (!ids.length || !window.confirm(`确认删除已选的 ${ids.length} 个任务吗？`)) return;
    const results = await Promise.allSettled(ids.map((id) => api(`/api/tasks/${id}`, { method: 'DELETE' })));
    const failedIds = ids.filter((_id, index) => results[index].status === 'rejected');
    const deletedIds = ids.filter((_id, index) => results[index].status === 'fulfilled');
    setSelectedIds(failedIds);
    setSelectedId((current) => deletedIds.includes(current) ? null : current);
    await refresh();
    if (failedIds.length) setNotice({ type: 'error', text: `已删除 ${deletedIds.length} 个任务，${failedIds.length} 个任务删除失败，请重试` });
    else setNotice({ type: 'success', text: `已删除 ${deletedIds.length} 个任务` });
  };
  const openFolder = async (id) => { try { await api(`/api/tasks/${id}/open-folder`, { method: 'POST' }); setNotice({ type: 'success', text: '已在资源管理器中定位文件' }); } catch (error) { setNotice({ type: 'error', text: error.message }); } };
  const saveSettings = async (next) => { try { const result = await api('/api/settings', { method: 'PUT', body: JSON.stringify(next) }); setSettings(result); setShowSettings(false); setNotice({ type: 'success', text: '设置已保存' }); } catch (error) { setNotice({ type: 'error', text: error.message }); } };
  const finishOnboarding = async (next) => { try { const result = await api('/api/settings', { method: 'PUT', body: JSON.stringify({ ...settings, ...next, hasCompletedOnboarding: true }) }); setSettings(result); setShowOnboarding(false); setNotice({ type: 'success', text: '本地工作区已准备就绪' }); } catch (error) { setNotice({ type: 'error', text: error.message }); } };
  const changeFormat = async (id, selectedFormat) => { try { await api(`/api/tasks/${id}`, { method: 'PUT', body: JSON.stringify({ selectedFormat }) }); await refresh(); } catch (error) { setNotice({ type: 'error', text: error.message }); } };
  const analyzeTask = async (id) => { try { await api(`/api/tasks/${id}/analyze`, { method: 'POST' }); setNotice({ type: 'success', text: '媒体流分析已更新' }); await refresh(); } catch (error) { setNotice({ type: 'error', text: error.message }); } };

  const handleDrop = (event) => { event.preventDefault(); const file = event.dataTransfer.files?.[0]; if (file) { const reader = new FileReader(); reader.onload = () => setInput(String(reader.result || '')); reader.readAsText(file); } };
  const importTextFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { setInput(String(reader.result || '')); setNotice({ type: 'success', text: `已读取 ${file.name}` }); };
    reader.onerror = () => setNotice({ type: 'error', text: 'TXT 文件读取失败' });
    reader.readAsText(file);
  };
  const pasteClipboard = async () => {
    try { const text = await navigator.clipboard.readText(); setInput((current) => current ? `${current}\n${text}` : text); setNotice({ type: 'success', text: '已读取剪贴板中的链接' }); }
    catch { setNotice({ type: 'error', text: '浏览器未允许读取剪贴板，请直接粘贴到输入框' }); }
  };

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><CloudDownload size={19} strokeWidth={2.4} /></div><div><strong>LocalDrop</strong><small>本地视频素材库</small></div></div>
      <div className="workspace-switch"><span className="status-dot" /> 本地工作区 <ChevronDown size={15} /></div>
      <nav className="nav-list" aria-label="主导航">
        <NavItem icon={<Inbox />} label="下载队列" count={stats.total} active={filter !== 'completed'} onClick={() => setFilter('all')} />
        <NavItem icon={<History />} label="下载历史" count={stats.completed} active={filter === 'completed'} onClick={() => setFilter('completed')} />
        <NavItem icon={<Archive />} label="文件整理" onClick={() => setShowSettings(true)} />
      </nav>
      <div className="sidebar-label">工作台</div>
      <nav className="nav-list compact"><NavItem icon={<BarChart3 />} label="活动概览" /><NavItem icon={<Settings />} label="偏好设置" onClick={async () => { setSettings(await api('/api/settings')); setShowSettings(true); }} /></nav>
      <div className="sidebar-bottom"><div className="privacy-note"><ShieldCheck size={17} /><span><b>隐私模式</b><small>所有处理都在本机</small></span><Check size={15} /></div><div className="storage-mini"><div><span>本地存储</span><b>可用空间充足</b></div><div className="storage-track"><i /></div><small>下载文件保存在本机</small></div><div className="version">LOCALDROP <span>v0.1</span></div></div>
    </aside>
    <main className="main-content">
      <header className="topbar"><div className="breadcrumb"><span>工作台</span><i>/</i><b>{filter === 'completed' ? '下载历史' : '下载队列'}</b></div><div className="top-actions"><div className="engine-status" title={`yt-dlp ${health.versions?.ytDlp || '未检测'} / ffmpeg ${health.versions?.ffmpeg || '未检测'}`}><span className={health.ytDlp ? 'status-dot' : 'status-dot amber'} /> {health.ytDlp ? `yt-dlp ${health.versions?.ytDlp || '就绪'}` : 'yt-dlp 缺失'} <span className="engine-divider" /> <span className={health.ffmpeg ? 'ffmpeg-tick' : 'ffmpeg-tick missing'}>{health.ffmpeg ? <Check size={13} /> : <AlertTriangle size={13} />} ffmpeg {health.ffmpeg ? '就绪' : '缺失'}</span></div><button className="icon-button" title="刷新任务" aria-label="刷新任务" onClick={refresh}><RefreshCw size={17} /></button><button className="icon-button" title="设置" aria-label="设置" onClick={() => setShowSettings(true)}><Settings size={17} /></button><div className="avatar">LD</div></div></header>
      <section className="hero-section"><div className="eyebrow"><span className="eyebrow-line" /> 下载任务</div><div className="hero-heading"><div><h1>新建下载任务</h1><p>粘贴视频链接或导入 TXT，文件会保存到你设置的本地目录。</p></div><div className="hero-signal"><div className="signal-ring"><FolderOpen size={20} /></div><span>正在处理<br /><b>{stats.active} 个任务</b></span></div></div>
        <div className="capture-box" onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}><div className="capture-icon"><Link2 size={21} /></div><div className="capture-input"><textarea value={input} onChange={(event) => setInput(event.target.value)} placeholder="粘贴一个或多个视频链接，每行一个……" rows={2} /><div className="capture-hint"><button type="button" className="capture-hint-button" onClick={pasteClipboard}><Clipboard size={13} /> 支持批量粘贴</button><button type="button" className="capture-hint-button" onClick={() => fileInputRef.current?.click()}><Upload size={13} /> 导入 TXT 文件</button><span className="input-count">{input ? `${input.trim().split(/\s+/).filter(Boolean).length} 个链接` : '等待输入'}</span></div></div><button className="primary-button" onClick={() => importLinks(true)}><Sparkles size={17} /> 分析并加入</button><input ref={fileInputRef} className="sr-only" type="file" accept=".txt,text/plain" onClick={(event) => { event.target.value = ''; }} onChange={(event) => importTextFile(event.target.files?.[0])} /></div>
      </section>
      <section className="content-grid"><div className="queue-section"><div className="section-heading"><div><div className="section-kicker">DOWNLOAD QUEUE <span>{stats.total.toString().padStart(2, '0')}</span></div><h2>{filter === 'completed' ? '下载历史' : '下载队列'}</h2></div><div className="queue-actions"><div className="search-box"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索任务" /></div>{selectedIds.length > 0 && <><span className="selection-count">已选 {selectedIds.length}</span><button className="secondary-button" onClick={removeSelected}><Trash2 size={15} /> 批量删除</button></>}<button className="secondary-button" onClick={startAll}><Play size={15} /> 全部开始</button><button className="icon-button quiet" title="筛选" aria-label="筛选"><ListFilter size={16} /></button></div></div><div className="filter-tabs">{FILTERS.map((item) => <button key={item.key} className={filter === item.key ? 'active' : ''} onClick={() => setFilter(item.key)}>{item.label}<span>{item.key === 'all' ? stats.total : item.key === 'downloading' ? stats.active : item.key === 'queued' ? stats.waiting : item.key === 'completed' ? stats.completed : stats.failed}</span></button>)}</div><div className="task-list">{visibleTasks.length ? visibleTasks.map((item, index) => <TaskRow key={item.id} item={item} index={index} selected={selected?.id === item.id} selectedForDelete={selectedIds.includes(item.id)} onSelect={() => setSelectedId(item.id)} onToggleSelection={() => toggleSelected(item.id)} onAction={action} onRemove={remove} onOpenFolder={openFolder} />) : <EmptyState onFocus={() => document.querySelector('textarea')?.focus()} />}</div></div><aside className="inspector"><div className="inspector-head"><div><div className="section-kicker">SELECTED TASK</div><h3>任务详情</h3></div><button className="icon-button quiet" title="更多" aria-label="更多"><MoreHorizontal size={17} /></button></div>{selected ? <TaskInspector item={selected} onAction={action} onRemove={remove} onFormatChange={changeFormat} onAnalyze={analyzeTask} /> : <div className="inspector-empty"><div><Link2 size={22} /></div><p>选择一个任务<br />查看媒体详情</p></div>}<div className="pipeline"><div className="section-kicker">处理流程</div><PipelineStep icon={<Link2 />} label="链接识别" state="done" /><PipelineStep icon={<Sparkles />} label="质量分析" state={selected?.status === 'analyzing' ? 'active' : selected ? 'done' : ''} /><PipelineStep icon={<Download />} label="本地下载" state={selected?.status === 'downloading' ? 'active' : selected?.status === 'completed' ? 'done' : ''} /><PipelineStep icon={<Check />} label="文件整理" state={selected?.status === 'completed' ? 'done' : ''} /></div></aside></section>
      <footer className="footer-bar"><span><span className="status-dot" /> 服务正常</span><span className="footer-separator" /> <span>本地 API · localhost:{location.port || '4173'}</span><span className="footer-spacer" /><span><CircleHelp size={14} /> 快捷键 <kbd>?</kbd></span><span>最后同步 {new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span></footer>
    </main>
    {notice && <div className={`toast ${notice.type}`}><span>{notice.type === 'success' ? <Check size={16} /> : <X size={16} />}</span>{notice.text}</div>}
    {showSettings && <SettingsModal value={settings || {}} onClose={() => setShowSettings(false)} onSave={saveSettings} />}
    {showOnboarding && <OnboardingModal value={settings || {}} health={health} onSave={finishOnboarding} />}
  </div>;
}

function NavItem({ icon, label, count, active, onClick }) { return <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}>{React.cloneElement(icon, { size: 17 })}<span>{label}</span>{count !== undefined && <b>{count}</b>}</button>; }
function Metric({ icon, label, value, suffix, tone }) { return <div className={`metric metric-${tone}`}><div className="metric-icon">{React.cloneElement(icon, { size: 17 })}</div><div><span>{label}</span><strong>{value}<small>{suffix}</small></strong></div><div className="metric-spark"><i /><i /><i /><i /><i /></div></div>; }
function TaskRow({ item, selected, selectedForDelete, onSelect, onToggleSelection, onAction, onRemove, onOpenFolder }) {
  const colors = PLATFORM_COLORS[item.platform] || ['#242b37', '#93a4bf'];
  const isActive = item.status === 'downloading';
  const actionName = isActive ? 'pause' : ['queued', 'paused', 'failed', 'canceled'].includes(item.status) ? 'resume' : null;
  const statusLabel = item.status === 'completed' ? '已完成' : item.status === 'downloading' ? '下载中' : item.status === 'paused' ? '已暂停' : item.status === 'retrying' ? '自动重试' : item.status === 'failed' ? '失败' : item.status === 'canceled' ? '已取消' : '等待中';
  const source = item.source || {};
  const sourceClass = source.watermarkState === 'none' ? 'clean' : source.watermarkState === 'watermarked' ? 'watermarked' : 'unreported';
  return <article className={`task-row ${selected ? 'selected' : ''}`} onClick={onSelect}>
    <input type="checkbox" checked={selectedForDelete} onChange={onToggleSelection} onClick={(event) => event.stopPropagation()} aria-label={`选择任务 ${item.title}`} />
    <div className="thumb" style={{ '--thumb-a': colors[0], '--thumb-b': colors[1] }}><span>{item.platform === 'TikTok' ? '♪' : item.platform === 'YouTube' ? '▶' : '✦'}</span><small>{item.platform}</small>{item.thumbnail && <img src={item.thumbnail} alt="" />}</div>
    <div className="task-main"><div className="task-title-line"><h3>{item.title}</h3><span className={`task-status status-${item.status}`}>{item.status === 'completed' && <Check size={12} />}{item.status === 'downloading' && <LoaderCircle size={12} className="spin" />}{item.status === 'paused' && <Pause size={11} />}{item.status === 'retrying' && <RefreshCw size={11} className="spin" />}{item.status === 'queued' && <span className="status-hollow" />}{['failed', 'canceled'].includes(item.status) && <X size={12} />}{statusLabel}</span></div>
      <div className="task-meta"><span>{item.author}</span><i /> <span>{item.duration}</span><i /> <span>{item.resolution}</span><span className={`source-pill ${sourceClass}`}>{source.watermarkState === 'none' ? <BadgeCheck size={11} /> : source.watermarkState === 'watermarked' ? <AlertTriangle size={11} /> : <CircleHelp size={11} />}{source.watermarkState === 'none' ? '无水印已确认' : source.watermarkState === 'watermarked' ? '仅带水印源' : source.watermarkState === 'unavailable' ? '等待源流分析' : '水印未标注'}</span></div>
      <div className="task-progress"><div><div className="progress-track"><span style={{ width: `${item.progress}%` }} /></div><b>{Math.round(item.progress)}%</b></div><div className="task-speed">{isActive ? <><span>{item.speed}</span><i /> <span>剩余 {item.eta}</span></> : item.error ? <span className="error-text">{item.error}</span> : <span>{item.fileSize !== '--' ? item.fileSize : '等待开始'}</span>}</div></div>
    </div>
    <div className="task-actions">{actionName && <button className="row-action" title={isActive ? '暂停' : '开始或恢复'} aria-label={isActive ? '暂停' : '开始或恢复'} onClick={(event) => { event.stopPropagation(); onAction(item.id, actionName); }}>{isActive ? <Pause size={15} /> : <Play size={15} />}</button>}{item.status === 'completed' && <><button className="row-action done" title="快速重新下载" aria-label="快速重新下载" onClick={(event) => { event.stopPropagation(); onAction(item.id, 'restart'); }}><RefreshCw size={15} /></button><button className="row-action done" title="打开文件夹" aria-label="打开文件夹" onClick={(event) => { event.stopPropagation(); onOpenFolder(item.id); }}><FolderOpen size={15} /></button></>}<button className="row-action" title="删除任务" aria-label="删除任务" onClick={(event) => { event.stopPropagation(); onRemove(item.id); }}><Trash2 size={15} /></button></div>
  </article>;
}
function EmptyState({ onFocus }) { return <div className="empty-state"><div className="empty-art"><ArrowDownToLine size={27} /></div><h3>队列还是空的</h3><p>粘贴视频链接，开始建立你的本地素材库。</p><button className="secondary-button" onClick={onFocus}><Plus size={15} /> 添加第一个链接</button></div>; }
function TaskInspector({ item, onAction, onRemove, onFormatChange, onAnalyze }) {
  const isActive = item.status === 'downloading'; const selectedFormat = item.selectedFormat || 'bestvideo*+bestaudio/best'; const source = item.source || {};
  return <div className="task-inspector"><div className="inspector-cover" style={{ '--thumb-a': (PLATFORM_COLORS[item.platform] || ['#242b37', '#93a4bf'])[0], '--thumb-b': (PLATFORM_COLORS[item.platform] || ['#242b37', '#93a4bf'])[1] }}><span>{item.platform === 'TikTok' ? '♪' : '▶'}</span><div><small>{item.platform}</small><b>{item.resolution}</b></div></div><h4>{item.title}</h4><p className="inspector-author">{item.author} · {item.duration}</p>
    <div className={`source-summary ${source.watermarkState || 'unreported'}`}><div><span>Source</span><b>{source.label || '等待媒体分析'}</b></div><div><span>Watermark</span><b>{source.watermark || '未知'}</b></div><div><span>Video</span><b>{item.media?.video || '--'}</b></div><div><span>Audio</span><b>{item.media?.audio || '--'}</b></div></div>
    <label className="format-select">下载质量<select value={selectedFormat} onChange={(event) => onFormatChange(item.id, event.target.value)}>{(item.formats || []).map((format) => <option key={format.value} value={format.value}>{format.label} · {format.detail}</option>)}</select></label><dl><div><dt>文件格式</dt><dd>MP4</dd></div><div><dt>预计大小</dt><dd>{item.fileSize}</dd></div><div><dt>码率</dt><dd>{item.bitrate}</dd></div><div><dt>重试次数</dt><dd>{item.retryCount || 0}</dd></div></dl>
    <div className="task-log"><div className="task-log-head"><span>运行日志</span><span>{(item.logs || []).length}</span></div>{(item.logs || []).slice(-3).reverse().map((entry, index) => <div className={`log-line ${entry.level}`} key={`${entry.at}-${index}`}><time>{new Date(entry.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time><span>{entry.message}</span></div>)}</div>
    <div className="inspector-actions">{item.status !== 'completed' && <button className="primary-button" onClick={() => onAction(item.id, isActive ? 'pause' : 'resume')}>{isActive ? <Pause size={15} /> : <Play size={15} />}{isActive ? '暂停下载' : '开始下载'}</button>}{item.status === 'completed' && <button className="primary-button" onClick={() => onAction(item.id, 'restart')}><RefreshCw size={15} /> 重新下载</button>}<button className="icon-button quiet" title="重新分析媒体流" aria-label="重新分析媒体流" onClick={() => onAnalyze(item.id)}><Sparkles size={16} /></button><button className="icon-button quiet" title="删除" aria-label="删除" onClick={() => onRemove(item.id)}><Trash2 size={16} /></button></div></div>;
}
function PipelineStep({ icon, label, state }) { return <div className={`pipeline-step ${state}`}><span className="pipeline-icon">{React.cloneElement(icon, { size: 14 })}</span><span>{label}</span>{state === 'done' && <Check size={13} />}{state === 'active' && <LoaderCircle size={13} className="spin" />}</div>; }
function SettingsModal({ value, onClose, onSave }) {
  const [form, setForm] = useState(value);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="settings-modal"><div className="modal-head"><div><div className="section-kicker">WORKSPACE SETTINGS</div><h2>偏好设置</h2></div><button className="icon-button quiet" onClick={onClose} title="关闭" aria-label="关闭"><X size={18} /></button></div>
    <label>下载目录<input value={form.downloadDir || ''} onChange={(event) => setForm({ ...form, downloadDir: event.target.value })} /></label>
    <label>同时下载任务数<div className="range-line"><input type="range" min="1" max="6" value={form.maxConcurrent || 3} onChange={(event) => setForm({ ...form, maxConcurrent: Number(event.target.value) })} /><output>{form.maxConcurrent || 3}</output></div></label>
    <div className="settings-two-columns"><label>最大自动重试<input type="number" min="0" max="10" value={form.maxRetries ?? 3} onChange={(event) => setForm({ ...form, maxRetries: Math.max(0, Number(event.target.value)) })} /></label><label>重试间隔（秒）<input type="number" min="1" max="120" value={form.retryDelaySeconds ?? 4} onChange={(event) => setForm({ ...form, retryDelaySeconds: Math.max(1, Number(event.target.value)) })} /></label></div>
    <label>下载限速（MB/s，0 表示不限速）<input type="number" min="0" step="1" value={form.speedLimit || 0} onChange={(event) => setForm({ ...form, speedLimit: Math.max(0, Number(event.target.value)) })} /></label><label className="toggle-line"><span><b>按平台整理文件</b><small>自动创建 TikTok、YouTube 等子目录</small></span><input type="checkbox" checked={form.organizeByPlatform !== false} onChange={(event) => setForm({ ...form, organizeByPlatform: event.target.checked })} /></label><div className="modal-actions"><button className="secondary-button" onClick={onClose}>取消</button><button className="primary-button" onClick={() => onSave(form)}><Check size={15} /> 保存设置</button></div></div></div>;
}

function OnboardingModal({ value, health, onSave }) {
  const [downloadDir, setDownloadDir] = useState(value.downloadDir || '');
  return <div className="modal-backdrop onboarding-backdrop"><div className="onboarding-modal"><div className="onboarding-mark"><CloudDownload size={24} /></div><div className="section-kicker">LOCAL WORKSPACE</div><h2>准备本地下载工作区</h2><p>链接分析、下载队列和媒体合并都在此设备上处理。先确认保存目录和本地引擎状态。</p><div className="onboarding-engines"><span className={health.ytDlp ? 'ready' : 'missing'}>{health.ytDlp ? <Check size={14} /> : <AlertTriangle size={14} />} yt-dlp {health.ytDlp ? health.versions?.ytDlp || '已就绪' : '待安装'}</span><span className={health.ffmpeg ? 'ready' : 'missing'}>{health.ffmpeg ? <Check size={14} /> : <AlertTriangle size={14} />} ffmpeg {health.ffmpeg ? '已就绪' : '待安装'}</span></div><label>默认下载目录<input value={downloadDir} onChange={(event) => setDownloadDir(event.target.value)} /></label><button className="primary-button" onClick={() => onSave({ downloadDir })}><Check size={16} /> 开始使用</button></div></div>;
}

createRoot(document.getElementById('root')).render(<App />);
