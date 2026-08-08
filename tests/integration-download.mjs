import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeWithYtDlp, buildDownloadArgs, ytDlpPath } from '../server/engine.js';
import { extractUrls, parseUrlInput } from '../server/core.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'localdrop-integration-'));
const fixture = path.join(workspace, 'fixture.mp4');

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stdout = ''; let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; }); child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject); child.on('close', (code, signal) => code === 0 ? resolve({ stdout, stderr, code, signal }) : reject(Object.assign(new Error(`${command} exited with ${code ?? signal}: ${stderr.slice(-500)}`), { stdout, stderr, code, signal })));
  });
}

function createRangeServer(file) {
  return http.createServer((request, response) => {
    const stat = fs.statSync(file); const range = request.headers.range;
    response.setHeader('Accept-Ranges', 'bytes'); response.setHeader('Content-Type', 'video/mp4');
    if (request.method === 'HEAD') { response.setHeader('Content-Length', stat.size); response.end(); return; }
    if (!range) { response.writeHead(200, { 'Content-Length': stat.size }); fs.createReadStream(file).pipe(response); return; }
    const [startText, endText] = range.replace(/bytes=/, '').split('-'); const start = Number(startText); const end = endText ? Number(endText) : stat.size - 1;
    response.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(response);
  });
}

async function waitForPartial(file, child, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (fs.existsSync(file) && fs.statSync(file).size > 65536) return;
    if (child.exitCode !== null) throw new Error('download completed before interruption checkpoint');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('partial file checkpoint timed out');
}

async function download(url, output, speedLimit = 0) {
  const args = buildDownloadArgs({ url, selectedFormat: 'best' }, { preferMp4: true, maxRetries: 2, speedLimit }, output);
  return run(ytDlpPath(ROOT), args);
}

let server;
try {
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=44100', '-t', '10', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '5M', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', fixture]);
  assert.ok(fs.statSync(fixture).size > 1_000_000, 'fixture should be large enough for resume test');

  server = createRangeServer(fixture); await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port; const url = `http://127.0.0.1:${port}/fixture.mp4`;

  const analysis = await analyzeWithYtDlp(url, ROOT);
  assert.equal(Boolean(analysis.error), false, analysis.error);
  assert.ok(analysis.formats.length >= 1);

  const interruptedOutput = path.join(workspace, 'resume.%(ext)s');
  const interruptedArgs = buildDownloadArgs({ url, selectedFormat: 'best' }, { preferMp4: true, maxRetries: 2, speedLimit: 0.35 }, interruptedOutput);
  const interrupted = spawn(ytDlpPath(ROOT), interruptedArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  const partial = path.join(workspace, 'resume.mp4.part');
  await waitForPartial(partial, interrupted); interrupted.kill('SIGTERM'); await new Promise((resolve) => interrupted.once('close', resolve));
  const partialSize = fs.statSync(partial).size; assert.ok(partialSize > 65536);

  await download(url, interruptedOutput);
  const resumed = path.join(workspace, 'resume.mp4');
  assert.ok(fs.existsSync(resumed)); assert.ok(fs.statSync(resumed).size > partialSize);
  await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', resumed]);

  const urls = Array.from({ length: 10 }, (_, index) => `${url}?task=${index + 1}`);
  assert.equal(extractUrls(urls.join('\n')).length, 10);
  const queue = [...urls]; const workers = Array.from({ length: 3 }, async () => {
    while (queue.length) { const next = queue.shift(); const index = urls.indexOf(next); await download(next, path.join(workspace, `batch-${index + 1}.%(ext)s`)); }
  });
  await Promise.all(workers);
  assert.equal(fs.readdirSync(workspace).filter((name) => /^batch-\d+\.mp4$/.test(name)).length, 10);

  const input = parseUrlInput(`${url}\n${url}\nftp://invalid.example`);
  assert.equal(input.urls.length, 1); assert.equal(input.invalid.length, 1);

  console.log(JSON.stringify({
    ok: true,
    fixtureBytes: fs.statSync(fixture).size,
    singleLinkAnalyzed: true,
    batchDownloads: 10,
    duplicateFiltered: true,
    invalidReported: true,
    interruptedBytes: partialSize,
    resumedBytes: fs.statSync(resumed).size,
    ffprobeVerified: true,
  }, null, 2));
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(workspace, { recursive: true, force: true });
}
