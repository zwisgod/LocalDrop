import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { selectSourcePlan } from './source-selector.js';

const execFileAsync = promisify(execFile);

export function ytDlpPath(root) {
  const configured = process.env.YTDLP_BIN;
  if (configured) return configured;
  const localBinary = [
    path.join(root, '.venv', 'Scripts', 'yt-dlp.exe'),
    path.join(root, '.venv', 'bin', 'yt-dlp'),
  ].find((candidate) => fs.existsSync(candidate));
  return localBinary || 'yt-dlp';
}

export function ffmpegPath(root) {
  const configured = process.env.FFMPEG_BIN;
  if (configured) return configured;
  if (!root) return 'ffmpeg';
  const localBinary = [
    path.join(root, '.tools', 'ffmpeg', 'bin', 'ffmpeg.exe'),
    path.join(root, '.tools', 'ffmpeg', 'bin', 'ffmpeg'),
  ].find((candidate) => fs.existsSync(candidate));
  return localBinary || 'ffmpeg';
}

export async function probeBinary(binary, root) {
  const command = binary === 'yt-dlp' ? ytDlpPath(root) : binary === 'ffmpeg' ? ffmpegPath(root) : binary;
  try {
    const versionArgs = binary === 'ffmpeg' ? ['-version'] : ['--version'];
    const { stdout } = await execFileAsync(command, versionArgs, { timeout: 5000 });
    return { available: true, version: stdout.trim().split(/\r?\n/)[0] || '已安装', path: command };
  } catch {
    return { available: false, version: '', path: command };
  }
}

export async function checkYtDlpVersion(root) {
  const installed = await probeBinary('yt-dlp', root);
  if (!installed.available) return { ...installed, latest: '', current: false, checked: true };
  try {
    const response = await fetch('https://pypi.org/pypi/yt-dlp/json', { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const latest = (await response.json())?.info?.version || '';
    const normalize = (value) => String(value).split(/[.-]/).map((part) => Number(part) || 0);
    const left = normalize(installed.version); const right = normalize(latest);
    const length = Math.max(left.length, right.length); let current = true;
    for (let index = 0; index < length; index += 1) { if ((left[index] || 0) !== (right[index] || 0)) { current = (left[index] || 0) > (right[index] || 0); break; } }
    return { ...installed, latest, current, checked: true };
  } catch { return { ...installed, latest: '', current: null, checked: false }; }
}

function formatDuration(seconds) {
  if (!Number.isFinite(Number(seconds))) return '--:--';
  const total = Math.round(Number(seconds));
  return `${Math.floor(total / 60).toString().padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}`;
}

function formatBytes(bytes) {
  if (!bytes) return '--';
  const units = ['B', 'KB', 'MB', 'GB']; let value = Number(bytes); let index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

export function extractionError(error) {
  const detail = `${error?.stderr || ''}\n${error?.message || ''}`.toLowerCase();
  if (detail.includes('sign in') || detail.includes('login') || detail.includes('cookies')) return '平台要求登录验证';
  if (detail.includes('unable to extract universal data') || detail.includes('rehydration')) return 'TikTok 暂未返回可提取的媒体数据，请稍后重试或检查平台访问状态';
  if (detail.includes('impersonation') && detail.includes('no impersonate target')) return 'TikTok 提取需要浏览器指纹运行时，请安装 curl-cffi 后重试';
  if (detail.includes('timeout') || detail.includes('timed out')) return '元数据分析超时';
  if (detail.includes('unsupported url')) return '当前链接格式暂未被引擎识别';
  if (detail.includes('private') || detail.includes('unavailable')) return '媒体当前不可公开访问';
  return '暂未提取到完整元数据';
}

export async function analyzeWithYtDlp(url, root) {
  const binary = ytDlpPath(root);
  try {
    const { stdout } = await execFileAsync(binary, ['--dump-single-json', '--skip-download', '--no-warnings', '--no-playlist', url], { timeout: 25000, maxBuffer: 12 * 1024 * 1024 });
    const info = JSON.parse(stdout);
    const plan = selectSourcePlan(info.formats || []);
    if (!plan.selected) return { error: '未发现可下载的媒体流' };
    return {
      title: info.title || '未命名视频',
      author: info.uploader || info.channel || '未知作者',
      thumbnail: info.thumbnail || '',
      duration: formatDuration(info.duration),
      resolution: plan.selected.resolution,
      bitrate: plan.selected.bitrate,
      fileSize: plan.selected.fileSize !== '--' ? plan.selected.fileSize : formatBytes(info.filesize || info.filesize_approx),
      formats: plan.options,
      selectedFormat: plan.selected.value,
      source: plan.source,
      media: {
        video: `${plan.selected.resolution} · ${plan.selected.fps} · ${plan.selected.videoCodec} · ${plan.selected.bitrate}`,
        audio: plan.selected.audio,
        availableVideoCount: plan.availableVideoCount,
        availableAudioCount: plan.availableAudioCount,
      },
    };
  } catch (error) { return { error: extractionError(error) }; }
}

export function buildDownloadArgs(task, settings, output, root) {
  const args = [
    '-f', task.selectedFormat || 'bestvideo*+bestaudio/best',
    '--merge-output-format', settings.preferMp4 ? 'mp4' : 'mkv',
    '--newline', '--continue', '--retries', String(settings.maxRetries || 3),
    '--fragment-retries', String(settings.maxRetries || 3), '--file-access-retries', String(settings.maxRetries || 3),
    '--retry-sleep', 'http:exp=1:8', '--progress-template', 'download:LOCALDROP_PROGRESS|%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
  ];
  const ffmpeg = ffmpegPath(root);
  if (ffmpeg !== 'ffmpeg') args.push('--ffmpeg-location', path.dirname(ffmpeg));
  if (Number(settings.speedLimit) > 0) args.push('--limit-rate', `${Number(settings.speedLimit)}M`);
  if (task.forceRedownload) args.push('--force-overwrites');
  args.push('-o', output, task.url);
  return args;
}
