import readline from 'node:readline';
import { loadTasks, taskStats, displayStatus } from './core.js';

const API = process.env.LOCALDROP_API || 'http://127.0.0.1:4180';
const color = {
  reset: '\x1b[0m', dim: '\x1b[2m', cyan: '\x1b[36m', green: '\x1b[32m',
  yellow: '\x1b[33m', red: '\x1b[31m', white: '\x1b[97m', inverse: '\x1b[7m',
};
let selected = 0;
let search = '';
let details = false;
let help = false;
let message = '';

function terminalWidth() { return Math.max(48, Math.min(process.stdout.columns || 80, 118)); }
function visibleTasks() {
  const query = search.trim().toLowerCase();
  return loadTasks().filter((task) => !query || `${task.title} ${task.author} ${task.url}`.toLowerCase().includes(query));
}
function bar(progress, size) {
  const filled = Math.round((Math.min(100, Math.max(0, progress)) / 100) * size);
  return `${color.cyan}${'█'.repeat(filled)}${color.dim}${'░'.repeat(size - filled)}${color.reset}`;
}
function rowMark(status) {
  if (status === 'completed') return `${color.green}✓${color.reset}`;
  if (status === 'downloading') return `${color.cyan}●${color.reset}`;
  if (status === 'failed') return `${color.red}!${color.reset}`;
  if (status === 'paused') return `${color.yellow}Ⅱ${color.reset}`;
  return `${color.yellow}○${color.reset}`;
}
function compact(value, limit) { const text = String(value || ''); return text.length > limit ? `${text.slice(0, Math.max(1, limit - 1))}…` : text; }
function clear() { process.stdout.write('\x1b[2J\x1b[H'); }

function render() {
  const width = terminalWidth();
  const tasks = visibleTasks();
  const allTasks = loadTasks();
  const stats = taskStats(allTasks);
  selected = Math.max(0, Math.min(selected, Math.max(0, tasks.length - 1)));
  const active = allTasks.find((task) => task.status === 'downloading');
  clear();
  console.log(`${color.cyan}┌─ LOCAL VIDEO DOWNLOADER${color.reset} ${color.dim}local / ssh friendly${color.reset}`);
  console.log(`${color.dim}${'─'.repeat(width)}${color.reset}`);
  console.log(`${color.white}状态${color.reset}  ${active ? `${color.green}运行中${color.reset}` : '待命'}   任务 ${stats.total.toString().padStart(2)}   活跃 ${stats.active}   等待 ${stats.waiting}   完成 ${stats.completed}`);
  console.log(`${color.dim}${'─'.repeat(width)}${color.reset}`);
  if (help) {
    console.log(`${color.white}键盘操作${color.reset}`);
    console.log('  ↑ ↓    选择任务        Enter  查看或收起详情');
    console.log('  p      暂停或恢复      r      刷新队列');
    console.log('  /      搜索任务        ?      收起帮助');
    console.log('  q      退出');
    console.log(`${color.dim}${'─'.repeat(width)}${color.reset}`);
  }
  console.log(`${color.white}队列${color.reset}${search ? `  ${color.dim}筛选: ${search}${color.reset}` : ''}`);
  if (!tasks.length) console.log(`  ${color.dim}暂无匹配任务${color.reset}`);
  const titleLimit = Math.max(18, width - (details ? 26 : 41));
  for (const [index, item] of tasks.slice(0, details ? 7 : 12).entries()) {
    const focus = index === selected ? `${color.inverse}` : '';
    const end = focus ? color.reset : '';
    const progress = `${String(Math.round(item.progress)).padStart(3)}%`;
    if (width < 68) console.log(`${focus}${index === selected ? '›' : ' '} ${rowMark(item.status)} ${compact(item.title, titleLimit)}  ${progress}${end}`);
    else console.log(`${focus}${index === selected ? '›' : ' '} ${rowMark(item.status)} ${compact(item.title, titleLimit).padEnd(titleLimit)} ${bar(item.progress, 16)} ${progress} ${displayStatus(item.status)}${end}`);
  }
  console.log(`${color.dim}${'─'.repeat(width)}${color.reset}`);
  if (details && tasks[selected]) {
    const item = tasks[selected];
    console.log(`${color.white}详情${color.reset}  ${compact(item.title, Math.max(20, width - 10))}`);
    console.log(`平台 ${item.platform}  作者 ${compact(item.author, 22)}  时长 ${item.duration}  质量 ${item.resolution}`);
    console.log(`源流 ${compact(item.source?.label || '等待媒体分析', Math.max(20, width - 19))}  水印 ${item.source?.watermark || '未知'}`);
    console.log(`视频 ${compact(item.media?.video || '--', Math.max(20, width - 8))}`);
    console.log(`音频 ${compact(item.media?.audio || '--', Math.max(20, width - 8))}`);
    console.log(`状态 ${displayStatus(item.status)}  进度 ${Math.round(item.progress)}%  速度 ${item.speed}  剩余 ${item.eta}`);
    if (item.error) console.log(`${color.yellow}提示 ${compact(item.error, Math.max(20, width - 8))}${color.reset}`);
    const latestLog = item.logs?.at(-1);
    if (latestLog) console.log(`${color.dim}日志 ${new Date(latestLog.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}  ${compact(latestLog.message, Math.max(20, width - 15))}${color.reset}`);
    console.log(`${color.dim}${'─'.repeat(width)}${color.reset}`);
  }
  console.log(`${color.white}活动${color.reset}  ${active ? `${active.speed}  剩余 ${active.eta}` : '当前没有进行中的任务'}${message ? `  ${color.yellow}${message}${color.reset}` : ''}`);
  console.log(`${color.dim}↑↓ 选择  Enter 详情  p 暂停/恢复  / 搜索  ? 帮助  q 退出${color.reset}`);
}

async function postAction(task, action) {
  try {
    const response = await fetch(`${API}/api/tasks/${task.id}/action`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
    });
    const body = await response.json().catch(() => ({}));
    message = response.ok ? (action === 'pause' ? '已暂停' : '已恢复') : body.error || '操作失败';
  } catch { message = `服务未连接 (${API})`; }
  render();
}

function promptSearch(rl) {
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  process.stdout.write('\n搜索关键词（留空清除）：');
  rl.question('', (answer) => {
    search = answer.trim(); selected = 0; message = search ? `筛选 ${search}` : '已清除筛选';
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    render();
  });
}

readline.emitKeypressEvents(process.stdin);
const input = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on('keypress', (_text, key) => {
  if (!key) return;
  const tasks = visibleTasks();
  if (key.name === 'q' || (key.ctrl && key.name === 'c')) { process.stdout.write('\x1b[0m\n'); process.exit(0); }
  if (key.name === 'up') { selected = Math.max(0, selected - 1); render(); return; }
  if (key.name === 'down') { selected = Math.min(Math.max(0, tasks.length - 1), selected + 1); render(); return; }
  if (key.name === 'return') { details = !details; render(); return; }
  if (key.name === 'r') { message = '已刷新'; render(); return; }
  if (key.name === '/') { promptSearch(input); return; }
  if (key.name === '?') { help = !help; render(); return; }
  if (key.name === 'p' && tasks[selected]) {
    const item = tasks[selected];
    postAction(item, item.status === 'downloading' ? 'pause' : 'resume');
  }
});
render();
setInterval(render, 1000);
