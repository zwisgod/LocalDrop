import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DATA_DIR = path.join(ROOT, 'data');
export const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');
export const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

export const DEFAULT_SETTINGS = {
  downloadDir: path.join(ROOT, 'downloads'),
  maxConcurrent: 3,
  speedLimit: 0,
  maxRetries: 3,
  retryDelaySeconds: 4,
  organizeByPlatform: true,
  preferMp4: true,
  hasCompletedOnboarding: false,
};

export function ensureStorage() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(DEFAULT_SETTINGS.downloadDir, { recursive: true });
  if (!fs.existsSync(TASKS_FILE)) fs.writeFileSync(TASKS_FILE, '[]\n');
  if (!fs.existsSync(SETTINGS_FILE)) fs.writeFileSync(SETTINGS_FILE, JSON.stringify(DEFAULT_SETTINGS, null, 2));
}

export function loadTasks() {
  ensureStorage();
  try { return JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8')).map(normalizeTask); } catch { return []; }
}

function normalizeTask(task) {
  const best = { label: '最佳可用', detail: '视频 + 音频', value: 'bestvideo*+bestaudio/best' };
  const sourceFormats = Array.isArray(task.formats) ? task.formats : [];
  const formats = sourceFormats.some((format) => format.value === best.value) ? sourceFormats : [best, ...sourceFormats];
  const selectedFormat = formats.some((format) => format.value === task.selectedFormat) ? task.selectedFormat : best.value;
  return {
    ...task,
    formats,
    selectedFormat,
    retryCount: Number(task.retryCount || 0),
    logs: Array.isArray(task.logs) ? task.logs.slice(-80) : [],
    source: task.source || { label: '等待分析媒体源', watermark: '未知', watermarkState: 'unavailable', confidence: 'none', original: false },
    media: task.media || { video: '--', audio: '--', availableVideoCount: 0, availableAudioCount: 0 },
  };
}

export function saveTasks(tasks) {
  ensureStorage();
  const temp = `${TASKS_FILE}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(tasks, null, 2));
  fs.renameSync(temp, TASKS_FILE);
}

export function loadSettings() {
  ensureStorage();
  try { return sanitizeSettings(JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))); } catch { return sanitizeSettings(DEFAULT_SETTINGS); }
}

export function saveSettings(settings) {
  ensureStorage();
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(sanitizeSettings(settings), null, 2));
  return loadSettings();
}

export function sanitizeSettings(input = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...input };
  const numeric = (value, fallback, min, max) => { const number = Number(value); return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback; };
  return {
    ...merged,
    downloadDir: typeof merged.downloadDir === 'string' && merged.downloadDir.trim() ? merged.downloadDir.trim() : DEFAULT_SETTINGS.downloadDir,
    maxConcurrent: Math.round(numeric(merged.maxConcurrent, DEFAULT_SETTINGS.maxConcurrent, 1, 8)),
    speedLimit: numeric(merged.speedLimit, DEFAULT_SETTINGS.speedLimit, 0, 1024),
    maxRetries: Math.round(numeric(merged.maxRetries, DEFAULT_SETTINGS.maxRetries, 0, 10)),
    retryDelaySeconds: Math.round(numeric(merged.retryDelaySeconds, DEFAULT_SETTINGS.retryDelaySeconds, 1, 120)),
    organizeByPlatform: Boolean(merged.organizeByPlatform),
    preferMp4: Boolean(merged.preferMp4),
    hasCompletedOnboarding: Boolean(merged.hasCompletedOnboarding),
  };
}

export function extractUrls(input = '') {
  const text = String(input).replace(/[<>]/g, ' ');
  const matches = text.match(/https?:\/\/.*?(?=https?:\/\/|[\s,，;；]|$)/gi) || [];
  return [...new Set(matches.map((url) => url.replace(/[)\]}'"，。！？]+$/g, '')))].filter(isSupportedUrl);
}

export function parseUrlInput(input = '') {
  const urls = extractUrls(input);
  let remaining = String(input);
  for (const url of urls) remaining = remaining.split(url).join(' ');
  const invalid = remaining
    .split(/[\s,，;；]+/)
    .map((value) => value.trim().replace(/[)\]}'"，。！？]+$/g, ''))
    .filter(Boolean)
    .filter((value) => /:\/\//.test(value) || /^www\./i.test(value));
  return { urls, invalid };
}

export function isSupportedUrl(value) {
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) && Boolean(parsed.hostname);
  } catch { return false; }
}

export function platformFromUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('tiktok')) return 'TikTok';
    if (host.includes('youtube') || host === 'youtu.be') return 'YouTube';
    if (host.includes('instagram')) return 'Instagram';
    if (host.includes('douyin')) return '抖音';
    return host.split('.')[0] || '视频';
  } catch { return '视频'; }
}

export function taskIdFor(url) {
  return crypto.createHash('sha1').update(url.trim()).digest('hex').slice(0, 12);
}

export function createTask(url, patch = {}) {
  const platform = platformFromUrl(url);
  return {
    id: taskIdFor(url),
    url: url.trim(),
    platform,
    title: patch.title || `待分析 · ${platform} 视频`,
    author: patch.author || '等待提取信息',
    thumbnail: patch.thumbnail || '',
    duration: patch.duration || '--:--',
    formats: patch.formats || [{ label: '最佳可用', detail: '视频 + 音频', value: 'bestvideo*+bestaudio/best' }],
    selectedFormat: patch.selectedFormat || 'bestvideo*+bestaudio/best',
    resolution: patch.resolution || '自动选择',
    bitrate: patch.bitrate || '--',
    fileSize: patch.fileSize || '--',
    status: patch.status || 'queued',
    progress: Number(patch.progress || 0),
    speed: patch.speed || '等待中',
    eta: patch.eta || '--:--',
    error: patch.error || '',
    retryCount: Number(patch.retryCount || 0),
    logs: patch.logs || [{ at: new Date().toISOString(), level: 'info', message: '链接已加入本地队列' }],
    source: patch.source || { label: '等待分析媒体源', watermark: '未知', watermarkState: 'unavailable', confidence: 'none', original: false },
    media: patch.media || { video: '--', audio: '--', availableVideoCount: 0, availableAudioCount: 0 },
    outputPath: patch.outputPath || '',
    createdAt: patch.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function recoverInterruptedTasks(tasks) {
  return tasks.map((task) => task.status === 'downloading' || task.status === 'analyzing'
    ? { ...task, status: 'paused', speed: '会话中断，可恢复', eta: '--:--', error: '上次运行未正常结束，已保留断点文件，可继续下载。', updatedAt: new Date().toISOString(), logs: [...(task.logs || []), { at: new Date().toISOString(), level: 'warn', message: '检测到上次会话中断，任务已转为可恢复状态' }].slice(-80) }
    : task);
}

export const STATUS_LABELS = {
  queued: '等待中',
  analyzing: '分析中',
  downloading: '下载中',
  paused: '已暂停',
  retrying: '自动重试中',
  completed: '已完成',
  failed: '失败',
  canceled: '已取消',
};

export function displayStatus(status) { return STATUS_LABELS[status] || status; }

export function taskStats(tasks) {
  return tasks.reduce((stats, task) => {
    stats.total += 1;
    if (task.status === 'downloading') stats.active += 1;
    if (task.status === 'queued' || task.status === 'analyzing' || task.status === 'paused' || task.status === 'retrying') stats.waiting += 1;
    if (task.status === 'completed') stats.completed += 1;
    if (task.status === 'failed' || task.status === 'canceled') stats.failed += 1;
    return stats;
  }, { total: 0, active: 0, waiting: 0, completed: 0, failed: 0 });
}
