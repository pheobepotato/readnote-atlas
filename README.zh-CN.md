# Readnote Atlas

**读 X 长帖，一段英文配一段中文。看 YouTube 访谈，随手记下值得回听的那一分钟。**

[English](README.md) · [快速安装](#快速安装) · [配置翻译](#配置翻译) · [让 AI 帮你安装](#让-ai-帮你安装) · [数据与隐私](PRIVACY.md)

Readnote Atlas 是一款开源 Chrome 扩展，给习惯用中文思考、想直接读英文原文的人用。你可以随时核对原句，保存摘录和自己的想法。笔记先存在本机，也可以同步到 Obsidian 或 Notion。

![X 阅读示例。鼠标移到中文上，对应英文会高亮。双击 edge，就能看到它在原句里指的是“优势”。](docs/images/x-reading.png)

## 可以怎么用

| 场景 | 试试这个操作 |
| --- | --- |
| **读 X** | 点右侧翻译图标，长帖、引用、回复和文章都能逐段对照。鼠标移到译文上，对应的英文就会亮起。向下滚动时，新加载的帖子会接着翻译。 |
| **查单词和短语** | 在 X 双语模式下双击单词，查看音标、词性和这句话里的意思。原文模式或普通网页里，选词后点 **Look up**。短语最多选 5 个词。 |
| **读文章** | 选中文字就能高亮、划线、写批注，或保存带原文链接的摘录。切回原文时，笔记和高亮都会保留。 |
| **看 YouTube** | 在播放器画面内居中显示英文与简体中文字幕。可以读中文概览、搜索逐字稿，点时间戳跳回原处，或随手给某句话加书签。 |
| **整理笔记** | 网页摘录带来源链接，视频笔记带可跳转的时间戳。可以留在 Chrome，也可以同步到自己的 Obsidian 或 Notion。 |

## 快速安装

**想先试试，不用填 API Key。** 仓库里已经有构建好的扩展。用 Chrome 116 或更新版本，就可以先试网页高亮和读取 YouTube 已有字幕。

1. [下载 ZIP](https://github.com/pheobepotato/readnote-atlas/archive/refs/heads/main.zip)，解压到一个以后不会随手删除的文件夹。
2. 在 Chrome 地址栏打开 `chrome://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
3. 刷新一篇英文文章，选中一句话，点一个高亮颜色。也可以打开带字幕的 YouTube 视频，在 Atlas 侧栏查看 **Transcript**。

如果你主要用它读 X，请继续下面的配置。网页翻译和视频翻译各有一个设置入口。

## 配置翻译

### X、网页翻译和查词

安装 Node.js 22.19 或更新版本，在包含 `package.json` 的目录打开终端，依次运行以下命令。

```bash
npm ci
npm run companion
```

打开[本机设置页](http://127.0.0.1:8791/setup)，选择 DeepSeek、OpenAI 或 MiniMax，填入自己的 API Key 并保存。修改密钥后，按 Ctrl+C 停止服务，再运行 `npm run companion`。阅读时保持服务运行。需要同步笔记时，可以在同一页单独配置 Obsidian 或 Notion。

打开一条英文长帖，点击右侧翻译图标。变蓝代表双语模式已开启。每个 X 标签页最多同时翻译 3 段，优先处理视野内打开的帖子。某段等待 6 秒后，可点该段旁的 **Retry** 单独重试。约 25 秒仍未返回时，该段会暂停，其他段落继续翻译。图标菜单里的 **Retry translation** 可重试慢段和失败段。再次点击图标即可停止翻译。Atlas 会跳过用户名、互动数字、编辑框和私信。

### YouTube 字幕和中文概览

在 Chrome 的 Readnote Atlas 扩展选项里配置视频 AI 服务。可选 DeepSeek、OpenAI、Gemini、OpenRouter 或自定义 OpenAI 兼容接口。只读已有字幕无需密钥。

字幕框可以拖动、缩放。有逐词时间戳时，英文会跟随说话进度。侧栏的 **Overview、Notes、Transcript、Library** 分别用于读概览、记笔记、查原句和回看视频。前台累计播放满 10 分钟的视频会自动进入观看记录。

**费用和隐私。** 服务商可能按量计费。X 翻译会处理屏幕内及附近的内容。双语模式下选中单词，会把词和附近的原句片段发给你配置的服务。加载 YouTube 视频时可能触发预翻译和概览生成。笔记默认保存在 Chrome 本地。[查看完整数据流](PRIVACY.md)

## 让 AI 帮你安装

<details>
<summary>展开并复制给 Codex 或 Claude Code</summary>

```text
请帮我安装 https://github.com/pheobepotato/readnote-atlas
克隆仓库，或安全地更新已有副本。保留我的本地改动和 .env.local。
使用 Node.js 22.19 或更新版本，运行 npm ci 和 npm run check。
如果可以操作浏览器，把包含 manifest.json 的目录加载为已解压的 Chrome 扩展。
先带我试试无需密钥的网页高亮和 YouTube 原文字幕。
为 X 翻译和查词启动 npm run companion，打开 http://127.0.0.1:8791/setup。
告诉我在哪里单独配置视频 AI。密钥由我自己填写，不要写进对话、日志或提交记录。
最后告诉我安装路径、检查结果和仍需手动完成的步骤。
```

</details>

## 更多用法

<details>
<summary>切换窗口时继续看字幕</summary>

在支持文档画中画的 Chrome 上，未连接桌面助手时，点 **Captions → Float** 打开浮窗。可以调倍速、拖动进度条、前后跳转 15 秒或添加书签。

在 macOS 上，还可以安装 Apple Command Line Tools，复制 `chrome://extensions` 中的扩展 ID，首次运行以下命令。

```bash
npm run desktop:captions -- --extension-id=YOUR_READNOTE_ATLAS_ID
```

以后只需运行 `npm run desktop:captions`。播放时离开 YouTube 标签页，字幕会悬浮在其他窗口上方。回到视频页后自动隐藏。[查看桌面字幕说明](scripts/desktop-captions/README.md)

</details>

<details>
<summary>没有字幕怎么办</summary>

先在 YouTube 打开「显示转录稿」，再回到 Atlas 重试。字幕能否获取取决于视频本身和 YouTube。暂不支持 Shorts、直播和私密视频。Supadata 是默认关闭的可选备用来源。

也可以在侧栏导入不超过 1 MB 的 SRT 或 WebVTT 文件。如果有本地 WAV 音频，安装 [whisper.cpp](https://github.com/ggml-org/whisper.cpp) 和模型，运行 `npm run captions:whisper -- recording.wav ggml-base.en.bin`，再导入生成的 `recording.wav.srt`。音频留在本机，导入的字幕文本可能发送给你选择的 AI 服务商。

</details>

<details>
<summary>开发、检查和更新</summary>

```bash
git clone https://github.com/pheobepotato/readnote-atlas.git
cd readnote-atlas
npm ci
npm run check
```

`npm run check` 会构建扩展、检查类型、运行测试并审计发布文件。运行 `npm run package` 可以在 `dist/` 生成扩展 ZIP。

用 Git 安装的用户，依次运行 `git pull --ff-only`、`npm ci` 和 `npm run check`。用 ZIP 安装的用户，在原目录更新项目文件，保留私有的 `.env.local`。随后在 `chrome://extensions` 重新加载扩展，刷新已打开的网页，重启正在运行的本地服务和桌面助手。

</details>

## 个人使用报告

在网页翻译图标旁的菜单或扩展设置页顶部打开 **My usage**，点击 **Enable tracking** 开始记录。默认关闭。可以按操作次数或使用天数排序，查看哪些功能一直没有使用，哪些请求比较慢或经常失败。自动查词、译文进入视野、双语字幕显示时长单独列出。遇到译文不准、漏译或排版问题，可以在 **Flag a problem** 选择场景并点选问题类型。

按天和版本汇总，统计窗口最长 90 天。只保存在本机 Chrome，可随时暂停、独立清空或导出选定时段的 JSON。不会把报告发给开发者。[统计范围和隐私说明](PRIVACY.md#optional-personal-usage-report)

## 为什么做这个工具

我读 X 长帖时，常常遇到十几段英文共用一大段中文的情况。等我想回头看看某个词原来怎么说，已经找不到对应的那句话了。看长访谈也一样，收藏了整段视频，回头还得找当时打动我的那一分钟。

所以我希望中文紧跟着英文，笔记也能把我带回原处。

> 翻译只是阅读辅助，不是终点。

遇到不好读的帖子或字幕问题，欢迎[提一个 Issue](https://github.com/pheobepotato/readnote-atlas/issues)。请附上公开示例、操作步骤和你期待的效果。截图前请遮住个人信息和密钥。

## 项目来源与致谢

Readnote Atlas 是一个独立项目，建立在两个基础之上：

- [Readnote](https://github.com/pheobepotato/readnote)：由本项目作者创建，确立了原始内容优先、本地批注和 Obsidian/Notion 知识工作流；
- [YouTube Digest v1.2.0](https://github.com/zarazhangrui/youtube-digest/releases/tag/v1.2.0)：由 **Zara Zhang** 创建，为 transcript 获取、双语视频学习、时间戳导航、解释和视频笔记提供开源基础与灵感。Atlas 视频工作流的部分代码在其 MIT License 下衍生，并进行了实质性的重新设计。

Readnote Atlas 不是 YouTube Digest 的官方版本，也不代表 Zara Zhang 的认可或背书。原始声明保留在 [LICENSE](LICENSE)，项目关系记录在 [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md)。

## 隐私与许可

完整数据流见 [PRIVACY.md](PRIVACY.md)。本项目采用 [MIT License](LICENSE) 开源。
