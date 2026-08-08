import test from 'node:test';
import assert from 'node:assert/strict';
import { createTask, extractUrls, parseUrlInput, platformFromUrl, sanitizeSettings, taskIdFor, taskStats } from '../server/core.js';

test('extractUrls handles multiline paste and duplicate links', () => {
  const urls = extractUrls('https://example.com/a\nhttps://example.com/a, https://www.tiktok.com/@sample/video/1');
  assert.deepEqual(urls, ['https://example.com/a', 'https://www.tiktok.com/@sample/video/1']);
});
test('extractUrls separates links pasted without whitespace', () => {
  const urls = extractUrls('https://example.com/ahttps://example.com/bhttps://example.com/c');
  assert.deepEqual(urls, ['https://example.com/a', 'https://example.com/b', 'https://example.com/c']);
});
test('parseUrlInput reports malformed URL candidates without discarding valid URLs', () => {
  const parsed = parseUrlInput('https://example.com/a ftp://invalid.example www.bad-link');
  assert.deepEqual(parsed.urls, ['https://example.com/a']);
  assert.deepEqual(parsed.invalid, ['ftp://invalid.example', 'www.bad-link']);
});
test('duplicate valid URLs are not counted as invalid input', () => {
  const parsed = parseUrlInput('https://example.com/a\nhttps://example.com/a\nftp://invalid.example');
  assert.equal(parsed.urls.length, 1);
  assert.deepEqual(parsed.invalid, ['ftp://invalid.example']);
});
test('platform detection and stable ids', () => {
  assert.equal(platformFromUrl('https://www.tiktok.com/@sample/video/1'), 'TikTok');
  assert.equal(taskIdFor('https://example.com/a'), taskIdFor('https://example.com/a'));
});
test('task stats reflect queue states', () => {
  const tasks = [createTask('https://example.com/1', { status: 'completed' }), createTask('https://example.com/2', { status: 'downloading' }), createTask('https://example.com/3', { status: 'queued' })];
  assert.deepEqual(taskStats(tasks), { total: 3, active: 1, waiting: 1, completed: 1, failed: 0 });
});
test('new tasks select the best available format by default', () => {
  const task = createTask('https://example.com/video');
  assert.equal(task.selectedFormat, 'bestvideo*+bestaudio/best');
  assert.equal(task.formats[0].value, task.selectedFormat);
});
test('ten concatenated links are all retained in batch order', () => {
  const input = Array.from({ length: 10 }, (_, index) => `https://example.com/video/${index + 1}`).join('');
  const urls = extractUrls(input);
  assert.equal(urls.length, 10);
  assert.equal(urls[0], 'https://example.com/video/1');
  assert.equal(urls[9], 'https://example.com/video/10');
});
test('settings are clamped to long-running queue-safe values', () => {
  const settings = sanitizeSettings({ maxConcurrent: 999, maxRetries: -4, retryDelaySeconds: 9999, speedLimit: 'bad', downloadDir: '  /tmp/videos  ' });
  assert.equal(settings.maxConcurrent, 8);
  assert.equal(settings.maxRetries, 0);
  assert.equal(settings.retryDelaySeconds, 120);
  assert.equal(settings.speedLimit, 0);
  assert.equal(settings.downloadDir, '/tmp/videos');
});
