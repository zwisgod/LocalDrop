const CLEAN_MARKERS = [
  /watermark[\s_-]*free/i,
  /without[\s_-]*watermark/i,
  /no[\s_-]*watermark/i,
  /clean[\s_-]*(?:source|stream|video)/i,
];
const WATERMARK_MARKERS = [
  /watermarked/i,
  /(?:^|[\s_-])watermark(?:$|[\s_-])/i,
  /(?:^|[\s_-])wm(?:$|[\s_-])/i,
  /preview/i,
];
const ORIGINAL_MARKERS = [/(?:^|[\s_-])original(?:$|[\s_-])/i, /direct[\s_-]*(?:source|stream|media)/i, /source[\s_-]*(?:media|stream)/i];

const CODEC_RANK = { av01: 5, vp9: 4, hevc: 4, h265: 4, avc: 3, h264: 3, vp8: 2 };
const AUDIO_CODEC_RANK = { opus: 4, aac: 3, mp4a: 3, vorbis: 2, mp3: 1 };

function textFor(format) {
  return [format.format_note, format.format, format.protocol, format.url, format.manifest_url].filter(Boolean).join(' ');
}

function codecRank(codec, table) {
  const normalized = String(codec || '').toLowerCase();
  return Object.entries(table).find(([key]) => normalized.includes(key))?.[1] || 0;
}

export function watermarkEvidence(format) {
  const text = textFor(format);
  if (CLEAN_MARKERS.some((pattern) => pattern.test(text))) return { state: 'clean', confidence: 'explicit' };
  if (WATERMARK_MARKERS.some((pattern) => pattern.test(text))) return { state: 'watermarked', confidence: 'explicit' };
  return { state: 'unreported', confidence: 'unreported' };
}

export function isOriginalSource(format) {
  return ORIGINAL_MARKERS.some((pattern) => pattern.test(textFor(format)));
}

export function videoScore(format) {
  const watermark = watermarkEvidence(format).state;
  const sourceTier = watermark === 'clean' ? 3 : watermark === 'unreported' ? 2 : 1;
  const originalBonus = isOriginalSource(format) ? 1 : 0;
  const height = Number(format.height || 0);
  const width = Number(format.width || 0);
  const fps = Number(format.fps || 0);
  const bitrate = Number(format.tbr || format.vbr || 0);
  const hdr = /(?:hdr|hlg|dv)/i.test(String(format.dynamic_range || format.format_note || '')) ? 1 : 0;
  return sourceTier * 1e15 + originalBonus * 1e14 + height * 1e9 + width * 1e4 + fps * 1e6 + hdr * 1e5 + bitrate * 10 + codecRank(format.vcodec, CODEC_RANK);
}

export function audioScore(format) {
  return Number(format.abr || format.tbr || 0) * 100 + codecRank(format.acodec, AUDIO_CODEC_RANK);
}

function isVideoFormat(format) {
  if (format.vcodec === 'none') return false;
  if (format.vcodec && format.vcodec !== 'unknown') return true;
  const audioExtensions = new Set(['m4a', 'mp3', 'aac', 'opus', 'ogg', 'wav', 'flac']);
  return !audioExtensions.has(String(format.ext || '').toLowerCase()) && Boolean(format.url || format.protocol);
}

function mediaSize(format) {
  const size = Number(format.filesize || format.filesize_approx || 0);
  if (!size) return '--';
  const units = ['B', 'KB', 'MB', 'GB']; let value = size; let index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

function videoCodec(format) {
  const codec = String(format.vcodec || '').replace(/\..*$/, '');
  if (/^avc/i.test(codec)) return 'H.264';
  if (/^(hevc|hvc|h265)/i.test(codec)) return 'H.265';
  if (/^av01/i.test(codec)) return 'AV1';
  if (/^vp9/i.test(codec)) return 'VP9';
  return codec || '原始编码';
}

function audioCodec(format) {
  const codec = String(format?.acodec || '').replace(/\..*$/, '');
  if (/^(mp4a|aac)/i.test(codec)) return 'AAC';
  if (/^opus/i.test(codec)) return 'Opus';
  return codec || '原始音频';
}

function sourceDescriptor(format) {
  const evidence = watermarkEvidence(format);
  if (evidence.state === 'clean') return { source: '✓ 已确认原始无水印流', watermark: 'None', watermarkState: 'none', confidence: evidence.confidence };
  if (evidence.state === 'watermarked') return { source: '仅有带水印流', watermark: 'Watermarked', watermarkState: 'watermarked', confidence: evidence.confidence };
  return { source: '最高质量候选流', watermark: '平台未标注', watermarkState: 'unreported', confidence: evidence.confidence };
}

function makeOption(video, audio) {
  const descriptor = sourceDescriptor(video);
  const videoOnly = video.acodec === 'none';
  const value = videoOnly && audio ? `${video.format_id}+${audio.format_id}` : video.format_id;
  const resolution = video.height ? `${video.width || '?'} × ${video.height}` : '原始分辨率';
  const fps = video.fps ? `${Math.round(video.fps)} FPS` : '';
  const bitrate = video.tbr || video.vbr ? `${Math.round(video.tbr || video.vbr)} kbps` : '';
  const videoDetail = [resolution, fps, videoCodec(video), bitrate].filter(Boolean).join(' · ');
  const audioDetail = audio ? `${audioCodec(audio)}${audio.abr ? ` ${Math.round(audio.abr)} kbps` : ''}` : video.acodec !== 'none' ? audioCodec(video) : '无独立音频流';
  return {
    value,
    label: video.height ? `${video.height}p · ${videoCodec(video)}` : '原始视频流',
    detail: `${videoDetail} / ${audioDetail}`,
    source: descriptor.source,
    watermark: descriptor.watermark,
    watermarkState: descriptor.watermarkState,
    confidence: descriptor.confidence,
    videoId: video.format_id,
    audioId: videoOnly && audio ? audio.format_id : null,
    resolution,
    bitrate: bitrate || '--',
    fps: fps || '--',
    videoCodec: videoCodec(video),
    audio: audioDetail,
    fileSize: mediaSize(video),
  };
}

export function selectSourcePlan(allFormats = []) {
  const mediaFormats = allFormats.filter((format) => format && format.format_id && !String(format.format_id).startsWith('sb'));
  const videoFormats = mediaFormats.filter(isVideoFormat).sort((a, b) => videoScore(b) - videoScore(a));
  const audioFormats = mediaFormats.filter((format) => format.acodec && format.acodec !== 'none' && (!format.vcodec || format.vcodec === 'none')).sort((a, b) => audioScore(b) - audioScore(a));
  const bestAudio = audioFormats[0] || null;
  const options = videoFormats.slice(0, 12).map((video) => makeOption(video, bestAudio));
  const selected = options[0] || null;
  const source = selected ? {
    label: selected.source,
    watermark: selected.watermark,
    watermarkState: selected.watermarkState,
    confidence: selected.confidence,
    original: isOriginalSource(videoFormats[0]),
  } : { label: '未发现可下载媒体流', watermark: '未知', watermarkState: 'unavailable', confidence: 'none', original: false };
  return { selected, options, source, availableVideoCount: videoFormats.length, availableAudioCount: audioFormats.length };
}
