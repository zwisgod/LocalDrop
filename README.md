# LocalDrop 本地视频下载器

一个面向短视频与批量任务的本地下载管理器。界面、队列、历史和媒体处理都在本机运行；提取与下载交给 `yt-dlp`，合并与封装交给 `ffmpeg`。

## 已实现功能

- 中文桌面 Web UI：链接批量输入、TXT 导入、剪贴板读取、拖放、搜索、任务详情、设置和响应式窄屏布局。
- 队列调度：重复链接过滤、可配置并发数、开始全部、暂停、恢复、取消、重试和本地 JSON 历史。
- 媒体分析：平台、标题、作者、封面、时长、分辨率、码率、文件大小与可用格式；优先使用 `bv*+ba/b` 并输出 MP4。
- 源流选择：`server/source-selector.js` 先收集所有视频/音频流，再按明确无水印证据、原始源标记、分辨率、FPS、HDR、码率和编码排序；平台未明确标注时显示“水印未标注”，不会假装做过移除。
- 本地引擎：优先使用项目 `.venv/bin/yt-dlp`，`ffmpeg` 由系统路径发现；任一引擎缺失时 UI 会明确报告并阻止伪完成，安装后可直接重试。
- 稳定性：结构化进度模板、断点续传、分片重试、自动退避重试、ffmpeg 合并前置检查、会话中断恢复、任务运行日志和 yt-dlp 版本检查。
- SSH 终端 UI：`npm run tui` 提供高密度队列、进度、搜索、详情以及暂停/恢复操作。

## 运行

```bash
git clone https://github.com/YOUR_USERNAME/LocalDrop.git
cd LocalDrop
npm install
npm run dev
```

打开 [http://localhost:5173](http://localhost:5173)。默认数据位于 `data/`，下载目录默认为 `downloads/`，可从设置面板修改。首次运行时，应用会检查本机是否可用 `yt-dlp` 与 `ffmpeg`。

开发模式会同时启动 API（`4180`）和 Vite（`5173`）：

```bash
npm run dev
```

终端模式：

```bash
npm run tui
```

快捷键：`q` 退出，`r` 刷新，`p` 暂停/恢复，方向键选择，`Enter` 展开详情，`/` 搜索，`?` 帮助。

## 校验

```bash
npm test
npm run build
npm run test:integration
```

`npm test` 覆盖 URL 提取（含无分隔粘贴）、10 条批量输入、重复/无效链接、平台/任务 ID、队列统计、源流排序、水印证据和无重编码参数。`npm run test:integration` 使用临时本地 MP4 验证真实 yt-dlp 单链接分析、10 个并发下载、重复/无效输入、主动中断、`.part` 断点恢复和 ffprobe 文件校验；测试结束自动删除夹具。

为提高 TikTok 等平台的提取稳定性，安装命令包含 yt-dlp 的 `curl-cffi` 浏览器指纹运行时。它只在本机为 yt-dlp 提供传输实现，不调用第三方解析站；可用目标可通过 `.venv/bin/yt-dlp --list-impersonate-targets` 检查。

## 下载行为

分析与下载调用 `yt-dlp`，不使用第三方在线解析服务。下载命令固定采用：

```text
yt-dlp -f "VIDEO_ID+AUDIO_ID" --merge-output-format mp4 --continue --retries 3 --fragment-retries 3
```

`VIDEO_ID` 和 `AUDIO_ID` 来自 yt-dlp 的完整格式列表；若视频流本身已带音频则只使用一个流。只在合并或容器封装需要时调用 `ffmpeg`，不执行重编码。选择状态会显示：

```text
Source: ✓ 已确认原始无水印流
Quality: 1920 × 1080 · 60 FPS · H.265 · 12 Mbps
Audio: AAC 256 kbps
Watermark: None
```

平台未提供明确水印证据时显示 `Watermark: 平台未标注`；提取器明确返回带水印预览而没有其他候选时显示 `仅有带水印流`，任务仍保留最高可用质量。元数据分析失败会短重试 3 次并保留真实的未知字段，不会生成虚假的标题、时长或分辨率。

架构边界：`server/core.js` 只负责任务模型、输入和持久化；`server/source-selector.js` 是无副作用的质量/源流排序模块；`server/engine.js` 只负责 yt-dlp/ffmpeg 探测、元数据适配和下载参数；`server/index.js` 负责 HTTP API、队列调度和子进程生命周期；React 与 TUI 只消费任务状态和日志。

## 使用与合规

请只下载、处理和分享你拥有权利或已获得授权的内容，并遵守目标平台的服务条款与适用法律。LocalDrop 不提供绕过访问限制、移除版权保护或规避平台安全机制的功能。

## License

本项目采用 [MIT License](LICENSE)。
