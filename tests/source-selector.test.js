import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDownloadArgs, extractionError } from '../server/engine.js';
import { selectSourcePlan, watermarkEvidence } from '../server/source-selector.js';

const audio = { format_id: 'audio', vcodec: 'none', acodec: 'mp4a.40.2', abr: 256, ext: 'm4a' };

test('explicitly clean media is prioritized over a higher-quality unreported stream', () => {
  const plan = selectSourcePlan([
    { format_id: 'high', width: 1920, height: 1080, fps: 60, tbr: 12000, vcodec: 'hevc', acodec: 'none', format_note: 'adaptive' },
    { format_id: 'clean', width: 1280, height: 720, fps: 30, tbr: 3000, vcodec: 'avc1', acodec: 'none', format_note: 'watermark-free original stream' },
    audio,
  ]);
  assert.equal(plan.selected.videoId, 'clean');
  assert.equal(plan.source.watermarkState, 'none');
  assert.equal(plan.selected.value, 'clean+audio');
});

test('unreported source is selected before an explicitly watermarked fallback', () => {
  const plan = selectSourcePlan([
    { format_id: 'watermarked', width: 1920, height: 1080, fps: 60, tbr: 12000, vcodec: 'hevc', acodec: 'none', format_note: 'watermarked preview' },
    { format_id: 'candidate', width: 1280, height: 720, fps: 30, tbr: 2500, vcodec: 'avc1', acodec: 'none', format_note: 'adaptive' },
    audio,
  ]);
  assert.equal(plan.selected.videoId, 'candidate');
  assert.equal(plan.source.watermarkState, 'unreported');
});

test('watermark evidence only claims clean status for explicit extractor metadata', () => {
  assert.equal(watermarkEvidence({ format_note: 'watermark-free source' }).state, 'clean');
  assert.equal(watermarkEvidence({ format_note: 'watermarked preview' }).state, 'watermarked');
  assert.equal(watermarkEvidence({ format_note: 'adaptive http stream' }).state, 'unreported');
});

test('generic direct video remains selectable when extractor omits codec metadata', () => {
  const plan = selectSourcePlan([{ format_id: 'direct', ext: 'mp4', protocol: 'http', url: 'http://127.0.0.1/video.mp4' }]);
  assert.equal(plan.selected.videoId, 'direct');
  assert.equal(plan.selected.value, 'direct');
  assert.equal(plan.source.watermarkState, 'unreported');
});

test('download arguments preserve streams and include retry, resume and optional limit settings', () => {
  const args = buildDownloadArgs(
    { url: 'https://example.com/video', selectedFormat: 'video+audio', forceRedownload: false },
    { preferMp4: true, maxRetries: 4, speedLimit: 8 },
    '/tmp/video.%(ext)s',
  );
  assert.ok(args.includes('--continue'));
  assert.ok(args.includes('--merge-output-format'));
  assert.ok(args.includes('mp4'));
  assert.ok(args.includes('--limit-rate'));
  assert.ok(args.includes('8M'));
  assert.equal(args.includes('--recode-video'), false);
  assert.equal(args.includes('--remux-video'), false);
});

test('TikTok rehydration failures have a specific actionable status', () => {
  const message = extractionError({ stderr: 'ERROR: [TikTok] 123: Unable to extract universal data for rehydration' });
  assert.equal(message, 'TikTok 暂未返回可提取的媒体数据，请稍后重试或检查平台访问状态');
});
