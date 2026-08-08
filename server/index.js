import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createTask, parseUrlInput, loadSettings, loadTasks, saveSettings, saveTasks,
  taskIdFor, taskStats, ensureStorage, recoverInterruptedTasks,
} from './core.js';
import { analyzeWithYtDlp, buildDownloadArgs, checkYtDlpVersion, probeBinary, ytDlpPath } from './engine.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const app = express();
const PORT = Number(process.env.PORT || 4180);
const active = new Map();
let queueRunning = false;
let tasks = recoverInterruptedTasks(loadTasks());
let settings = loadSettings();
let persistTimer = null;
saveTasks(tasks);

app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => { persistTimer = null; saveTasks(tasks); }, 250);
}
function persistNow() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  saveTasks(tasks);
}
function updateTask(id, patch) {
  const index = tasks.findIndex((task) => task.id === id);
  if (index === -1) return null;
  tasks[index] = { ...tasks[index], ...patch, updatedAt: new Date().toISOString() };
  persist();
  return tasks[index];
}
function task(id) { return tasks.find((item) => item.id === id); }

function addLog(id, level, message) {
  const current = task(id);
  if (!current) return null;
  const logs = [...(current.logs || []), { at: new Date().toISOString(), level, message }].slice(-80);
  return updateTask(id, { logs });
}

async function engineHealth() {
  const [ytDlp, ffmpeg] = await Promise.all([probeBinary('yt-dlp', ROOT), probeBinary('ffmpeg', ROOT)]);
  return { ok: ytDlp.available && ffmpeg.available, mode: 'local', ytDlp: ytDlp.available, ffmpeg: ffmpeg.available, versions: { ytDlp: ytDlp.version, ffmpeg: ffmpeg.version } };
}

function unavailableMetadata(item) {
  return {
    title: `等待重新分析 · ${item.platform} 视频`, author: '平台元数据暂不可用', thumbnail: '', duration: '--:--', resolution: '--', bitrate: '--', fileSize: '--',
    formats: [{ label: '最高可用格式', detail: '分析失败后由 yt-dlp 下载时重新选择', value: 'bestvideo*+bestaudio/best' }], selectedFormat: 'bestvideo*+bestaudio/best',
    source: { label: '未确认媒体源', watermark: '未知', watermarkState: 'unavailable', confidence: 'none', original: false },
    media: { video: '--', audio: '--', availableVideoCount: 0, availableAudioCount: 0 },
  };
}

async function enrich(item) {
  updateTask(item.id, { status: 'analyzing', error: '' }); addLog(item.id, 'info', '正在通过 yt-dlp 分析所有可用媒体流');
  let result = await analyzeWithYtDlp(item.url, ROOT);
  for (let attempt = 1; result.error && attempt < 3; attempt += 1) {
    addLog(item.id, 'warn', `媒体分析失败：${result.error}；正在进行第 ${attempt + 1}/3 次尝试`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 800));
    result = await analyzeWithYtDlp(item.url, ROOT);
  }
  const metadata = result.error ? unavailableMetadata(item) : result;
  const updated = updateTask(item.id, { ...metadata, status: 'queued', error: result.error ? `${result.error}，任务已保留，可直接尝试下载或稍后重试。` : '' });
  addLog(item.id, result.error ? 'warn' : 'success', result.error || `${updated.source.label}；已按无水印优先与质量排序完成选择`);
  return task(item.id);
}

function destinationFor(item) {
  const folder = settings.organizeByPlatform ? path.join(settings.downloadDir, item.platform) : settings.downloadDir;
  fs.mkdirSync(folder, { recursive: true });
  const safe = (item.title || item.id).normalize('NFKC').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80) || item.id;
  return path.join(folder, `${safe}-${item.id}.%(ext)s`);
}

function runRealDownload(item) {
  const current = task(item.id);
  if (!current) return;
  const output = destinationFor(current);
  const args = buildDownloadArgs(current, settings, output, ROOT);
  const child = spawn(ytDlpPath(ROOT), args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let lastLoggedPercent = -1;
  const parse = (chunk) => {
    const lines = chunk.toString().split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      const progress = line.match(/^LOCALDROP_PROGRESS\|\s*([\d.]+)%\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)/);
      if (progress) {
        const percent = Number(progress[1]);
        const speed = progress[4].trim() && progress[4].trim() !== 'NA' ? progress[4].trim() : '计算中';
        const eta = progress[5].trim() && progress[5].trim() !== 'NA' ? progress[5].trim() : '--:--';
        updateTask(item.id, { progress: percent, speed, eta, downloadedBytes: progress[2].trim(), totalBytes: progress[3].trim() });
        if (Math.floor(percent / 25) > lastLoggedPercent) { lastLoggedPercent = Math.floor(percent / 25); addLog(item.id, 'info', `下载进度 ${Math.floor(percent)}% · ${speed}`); }
        continue;
      }
      if (/^WARNING:/.test(line)) addLog(item.id, 'warn', line.replace(/^WARNING:\s*/, '').slice(0, 220));
      if (/^ERROR:/.test(line)) addLog(item.id, 'error', line.replace(/^ERROR:\s*/, '').slice(0, 220));
    }
  };
  child.stdout.on('data', parse); child.stderr.on('data', parse);
  child.on('error', (error) => {
    if (active.get(item.id)?.child !== child) return;
    active.delete(item.id); scheduleRetry(item.id, `下载进程启动失败：${error.message}`);
  });
  child.on('close', (code) => {
    if (active.get(item.id)?.child !== child) return;
    active.delete(item.id);
    if (code === 0) {
      updateTask(item.id, { status: 'completed', progress: 100, speed: '已完成', eta: '00:00', outputPath: output.replace('.%(ext)s', settings.preferMp4 ? '.mp4' : '.mkv'), retryCount: 0, forceRedownload: false, error: '' });
      addLog(item.id, 'success', '下载完成，媒体已按原始流合并且未重新编码'); dispatchQueue();
      return;
    }
    scheduleRetry(item.id, `yt-dlp 退出码 ${code}`);
  });
  active.set(item.id, { mode: 'real', child, paused: false });
  addLog(item.id, 'info', `下载已启动：${current.source?.label || '最高可用媒体流'}；格式 ${current.selectedFormat}`);
}

function scheduleRetry(id, reason) {
  const current = task(id);
  if (!current || current.status === 'canceled') return;
  const retryCount = Number(current.retryCount || 0) + 1;
  if (retryCount > Number(settings.maxRetries || 3)) {
    updateTask(id, { status: 'failed', speed: '下载失败', eta: '--:--', error: `${reason}；已达到 ${settings.maxRetries} 次自动重试上限。`, retryCount });
    addLog(id, 'error', `下载失败：${reason}；自动重试已耗尽`); dispatchQueue(); return;
  }
  const delay = Math.max(1, Number(settings.retryDelaySeconds || 4));
  updateTask(id, { status: 'retrying', speed: `${delay} 秒后重试`, eta: '--:--', error: `${reason}；正在进行第 ${retryCount}/${settings.maxRetries} 次自动重试。`, retryCount });
  addLog(id, 'warn', `${reason}；${delay} 秒后自动重试（${retryCount}/${settings.maxRetries}）`);
  setTimeout(() => {
    const pending = task(id);
    if (!pending || pending.status !== 'retrying') return;
    updateTask(id, { status: 'queued', speed: '等待恢复下载位' });
    startDownload(task(id)); dispatchQueue();
  }, delay * 1000);
  dispatchQueue();
}

function startDownload(item) {
  if (!item || active.has(item.id)) return item;
  const runningCount = [...active.values()].filter((handle) => !handle.paused).length;
  if (runningCount >= settings.maxConcurrent) { queueRunning = true; const queued = updateTask(item.id, { status: 'queued', speed: '等待空闲下载位' }); dispatchQueue(); return queued; }
  updateTask(item.id, { status: 'downloading', error: '' });
  active.set(item.id, { mode: 'pending', paused: false });
  engineHealth().then((health) => {
    if (!active.has(item.id) || task(item.id)?.status !== 'downloading') return;
    if (!health.ytDlp) { active.delete(item.id); updateTask(item.id, { status: 'failed', speed: '引擎缺失', error: '未检测到 yt-dlp，请完成本地引擎安装后重试。' }); addLog(item.id, 'error', 'yt-dlp 未安装或不可执行'); dispatchQueue(); return; }
    if (String(task(item.id)?.selectedFormat || '').includes('+') && !health.ffmpeg) { active.delete(item.id); updateTask(item.id, { status: 'failed', speed: '处理器缺失', error: '所选视频和音频需要 ffmpeg 合并，请安装 ffmpeg 后重试。' }); addLog(item.id, 'error', 'ffmpeg 缺失，已阻止会导致无声文件的下载'); dispatchQueue(); return; }
    runRealDownload(task(item.id));
  });
  return task(item.id);
}

function dispatchQueue() {
  if (!queueRunning) return;
  let slots = settings.maxConcurrent - [...active.values()].filter((handle) => !handle.paused).length;
  for (const item of [...tasks].reverse()) {
    if (slots <= 0) break;
    if (item.status === 'queued') { startDownload(item); slots -= 1; }
  }
  if (!tasks.some((item) => ['queued', 'downloading', 'retrying'].includes(item.status))) queueRunning = false;
}

app.get('/api/health', async (_req, res) => res.json(await engineHealth()));
app.get('/api/engine/version', async (_req, res) => res.json(await checkYtDlpVersion(ROOT)));
app.get('/api/tasks', (_req, res) => res.json({ tasks, stats: taskStats(tasks) }));
app.get('/api/stats', (_req, res) => res.json(taskStats(tasks)));
app.get('/api/settings', (_req, res) => res.json(settings));
app.put('/api/settings', (req, res) => { settings = saveSettings({ ...settings, ...req.body }); res.json(settings); });

app.post('/api/tasks/import', async (req, res) => {
  const { urls, invalid } = parseUrlInput(req.body?.input || '');
  const existing = new Set(tasks.map((item) => item.url));
  const added = [];
  for (const url of urls) {
    if (existing.has(url) || tasks.some((item) => item.id === taskIdFor(url))) continue;
    const item = createTask(url); tasks.unshift(item); added.push(item); existing.add(url); addLog(item.id, 'info', '已通过 URL 校验，等待媒体分析');
  }
  persist();
  if (req.body?.analyze !== false) await Promise.all(added.map(enrich));
  res.json({ added, skipped: urls.length - added.length, invalid: invalid.length, tasks, stats: taskStats(tasks) });
});

app.post('/api/tasks/:id/analyze', async (req, res) => {
  const item = task(req.params.id); if (!item) return res.status(404).json({ error: '任务不存在' });
  res.json(await enrich(item));
});
app.put('/api/tasks/:id', (req, res) => {
  const item = task(req.params.id); if (!item) return res.status(404).json({ error: '任务不存在' });
  const selectedFormat = req.body?.selectedFormat;
  if (selectedFormat && !item.formats?.some((format) => format.value === selectedFormat)) return res.status(400).json({ error: '所选质量不在当前媒体格式中' });
  const option = item.formats?.find((format) => format.value === selectedFormat);
  res.json(updateTask(item.id, option ? {
    selectedFormat: option.value,
    source: { ...item.source, label: option.source || item.source?.label, watermark: option.watermark || item.source?.watermark, watermarkState: option.watermarkState || item.source?.watermarkState, confidence: option.confidence || item.source?.confidence },
    media: { ...item.media, video: option.detail || item.media?.video, audio: option.audio || item.media?.audio },
  } : { selectedFormat: item.selectedFormat }));
});
app.post('/api/tasks/:id/start', (req, res) => { const item = task(req.params.id); if (!item) return res.status(404).json({ error: '任务不存在' }); res.json(startDownload(item)); });
app.post('/api/tasks/:id/open-folder', (req, res) => {
  const item = task(req.params.id);
  if (!item?.outputPath) return res.status(404).json({ error: '未找到已下载的文件' });
  const outputPath = path.resolve(item.outputPath);
  const downloadDir = path.resolve(settings.downloadDir);
  if ((outputPath !== downloadDir && !outputPath.startsWith(`${downloadDir}${path.sep}`)) || !fs.existsSync(outputPath)) {
    return res.status(404).json({ error: '下载文件不存在或已被移动' });
  }
  const explorer = spawn('explorer.exe', ['/select,', outputPath], { detached: true, stdio: 'ignore', windowsHide: true });
  explorer.unref();
  res.json({ opened: true });
});
app.post('/api/tasks/:id/action', (req, res) => {
  const item = task(req.params.id); if (!item) return res.status(404).json({ error: '任务不存在' });
  const action = req.body?.action;
  const handle = active.get(item.id);
  if (action === 'pause' && handle) {
    if (handle.mode === 'real' && process.platform === 'win32') {
      active.delete(item.id); handle.child.kill('SIGTERM');
    } else if (handle.mode === 'real') { handle.child.kill('SIGSTOP'); handle.paused = true; }
    else active.delete(item.id);
    const result = updateTask(item.id, { status: 'paused', speed: '已暂停', eta: item.eta });
    addLog(item.id, 'info', process.platform === 'win32' ? '用户已停止下载进程，断点文件会被保留并可恢复' : '用户已暂停任务，断点文件会被保留');
    dispatchQueue(); res.json(result); return;
  }
  if (action === 'resume') {
    const runningCount = [...active.values()].filter((entry) => !entry.paused).length;
    if (handle?.mode === 'real' && process.platform !== 'win32' && runningCount < settings.maxConcurrent) { handle.child.kill('SIGCONT'); handle.paused = false; updateTask(item.id, { status: 'downloading', speed: '恢复中' }); addLog(item.id, 'info', '已恢复下载进程'); }
    else if (handle?.mode === 'real' && process.platform !== 'win32') { updateTask(item.id, { status: 'paused', speed: '等待空闲下载位' }); }
    else if (handle?.mode === 'real') { res.json(task(item.id)); return; }
    else { addLog(item.id, 'info', '正在从保留的断点恢复下载'); startDownload(updateTask(item.id, { status: 'queued' })); }
    res.json(task(item.id)); return;
  }
  if (action === 'cancel') { if (handle?.mode === 'real') handle.child.kill('SIGTERM'); active.delete(item.id); const result = updateTask(item.id, { status: 'canceled', speed: '已取消', eta: '--:--' }); addLog(item.id, 'warn', '用户已取消任务，断点文件仍保留在本地'); dispatchQueue(); res.json(result); return; }
  if (action === 'retry') { if (handle?.mode === 'real') handle.child.kill('SIGTERM'); active.delete(item.id); updateTask(item.id, { status: 'queued', progress: 0, error: '', speed: '等待中', retryCount: 0 }); addLog(item.id, 'info', '用户发起重新下载，将尝试复用已保留的数据片段'); res.json(startDownload(task(item.id))); return; }
  if (action === 'restart') { if (handle?.mode === 'real') handle.child.kill('SIGTERM'); active.delete(item.id); updateTask(item.id, { status: 'queued', progress: 0, error: '', speed: '准备重新下载', retryCount: 0, forceRedownload: true }); addLog(item.id, 'info', '用户发起快速重新下载，将覆盖同名输出文件'); res.json(startDownload(task(item.id))); return; }
  res.status(400).json({ error: '未知操作' });
});
app.delete('/api/tasks/:id', (req, res) => { const handle = active.get(req.params.id); if (handle?.mode === 'real') handle.child.kill('SIGTERM'); active.delete(req.params.id); tasks = tasks.filter((item) => item.id !== req.params.id); persistNow(); res.status(204).end(); });
app.post('/api/tasks/start-all', (_req, res) => {
  for (const item of tasks) if (['paused', 'failed', 'canceled'].includes(item.status) && !active.has(item.id)) updateTask(item.id, { status: 'queued', error: '', speed: '等待中' });
  queueRunning = true;
  const before = [...active.values()].filter((handle) => !handle.paused).length;
  dispatchQueue();
  const after = [...active.values()].filter((handle) => !handle.paused).length;
  res.json({ started: Math.max(0, after - before) });
});

app.use((error, _req, res, _next) => {
  console.error('[localdrop]', error?.stack || error);
  if (res.headersSent) return;
  res.status(500).json({ error: '本地服务处理失败，请查看任务日志后重试。' });
});

ensureStorage();
const dist = path.join(ROOT, 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/')) return res.sendFile(path.join(dist, 'index.html'));
    return next();
  });
}
app.listen(PORT, () => console.log(`Local Video Downloader listening on http://localhost:${PORT}`));
