# Readnote Atlas

**Read X and articles in English and Chinese. Watch YouTube with bilingual subtitles. Save the exact passage or moment you want to revisit.**

[简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Set up translation](#set-up-translation) · [Install with an agent](#install-with-an-agent) · [Privacy](PRIVACY.md)

Readnote Atlas is an open-source Chrome extension for Chinese speakers who read and watch in English. It keeps the original in view and saves your notes locally. You can also send them to your Obsidian or Notion knowledge base.

![Example X post with Chinese under each paragraph. Hovering highlights the matching English. Double-clicking “edge” gives its meaning in this sentence.](docs/images/x-reading.png)

*在 X 上逐段对照，双击查词。看 YouTube 时，把值得回听的一句连同时间戳存下来。* [查看中文安装指南](README.zh-CN.md#快速安装)

## What you can do

| Where | Try this |
| --- | --- |
| **X** | Click the translation icon on the right. Read posts, quotes, replies and long articles paragraph by paragraph. Hover over Chinese to highlight the original. New posts translate as you scroll. |
| **Words and phrases** | In bilingual mode on X, double-click a word for its pronunciation, part of speech and meaning in context. In original view or on other articles, select up to five words and click **Look up**. |
| **Web articles** | Highlight a line, underline a phrase or add a note. Save a passage with its source link. Switching back to the original keeps your annotations. |
| **YouTube** | Follow bilingual captions, search the transcript, read a Chinese overview and jump back to a timestamp. Bookmark a moment without pausing to write. |
| **Obsidian and Notion** | Keep your notes in Chrome or sync selected excerpts and video notes to your own notebook. Video links take you back to the moment you saved. |

## Quick start

**Try it without an API key.** With Chrome 116 or later, you can highlight an article and read available YouTube captions using the files already built in this repository.

1. [Download the ZIP](https://github.com/pheobepotato/readnote-atlas/archive/refs/heads/main.zip), unzip it and keep the folder somewhere permanent.
2. Open `chrome://extensions`, turn on **Developer mode** and click **Load unpacked**. Select the folder that contains `manifest.json`.
3. Refresh an article, select a sentence and choose a highlight color. Or open a captioned YouTube video and choose **Transcript** in Atlas.

Want to translate a post on X? Complete the next step first. The extension and the local companion have separate settings.

## Set up translation

### X, article translation and word lookup

Install Node.js 22.19+ and run these commands in the folder containing `package.json`.

```bash
npm ci
npm run companion
```

Open [local setup](http://127.0.0.1:8791/setup), choose DeepSeek, OpenAI or MiniMax, and enter your API key. Restart the companion after changing credentials and keep it running while you read. The same setup page lets you connect Obsidian or Notion separately.

Open an English post on X and click the translation icon on the right edge. Blue means bilingual reading is on. Each X tab translates up to three paragraphs at once, prioritizing the open post while it’s in view. After six seconds you can click **Retry** beside a slow paragraph. After about 25 seconds that paragraph pauses while others continue. Use **Retry translation** in the icon menu to retry slow or failed paragraphs. Click the icon again to stop translation. Atlas skips usernames, engagement counts, editors and direct messages.

### YouTube

Open the extension’s **Options** and configure a video AI provider for translation and Overview. Choose DeepSeek, OpenAI, Gemini, OpenRouter or a custom OpenAI-compatible endpoint. Existing YouTube captions work without a key.

Atlas displays a draggable, resizable subtitle layer directly over the player. Captions follow word timestamps when available. Open **Overview → Notes → Transcript → Library** in the side panel to explore the video and your notes. The library adds a video after ten minutes of cumulative foreground playback.

**Costs and privacy.** AI providers may charge for usage. X translation covers content near the viewport, and selecting a word in bilingual mode sends the term and nearby sentence context. On YouTube, pretranslation and Overview can start when a video loads. Caches stay in Chrome. Notes sync only to destinations you enable. See [what each service receives](PRIVACY.md).

## Install with an agent

<details>
<summary>Copy a setup prompt for Codex or Claude Code</summary>

```text
Set up Readnote Atlas from https://github.com/pheobepotato/readnote-atlas.
Clone it or safely update my existing checkout. Preserve local changes and .env.local.
Use Node.js 22.19+ to run npm ci and npm run check. Load the folder containing
manifest.json as an unpacked Chrome extension if browser access is available.
Help me try an article highlight and existing YouTube captions without keys.
For X translation and word lookup, start npm run companion and open
http://127.0.0.1:8791/setup. Show me where to configure video AI separately.
Let me enter any credentials privately. Keep them out of chat, logs and commits.
Report the install path, check results and any remaining manual steps.
```

</details>

## More ways to use Atlas

<details>
<summary>Float captions while working in another window</summary>

Choose **Captions → Float** in Chrome with Document Picture-in-Picture when the desktop helper is disconnected. You can change playback speed, scrub the timeline, jump 15 seconds in either direction or save a bookmark.

For native macOS captions, install Apple Command Line Tools and run the following command once with the ID from `chrome://extensions`.

```bash
npm run desktop:captions -- --extension-id=YOUR_READNOTE_ATLAS_ID
```

Later, run `npm run desktop:captions`. The overlay appears when you leave a playing YouTube tab and hides when you return. [Desktop setup and troubleshooting](scripts/desktop-captions/README.md)

</details>

<details>
<summary>Find missing captions or import a subtitle file</summary>

Open YouTube’s **Show transcript** and retry in Atlas. Caption availability varies. Shorts, live streams and private videos are unsupported. Supadata is an optional fallback that is off by default.

Import an SRT or WebVTT file up to 1 MB from the side panel. For local WAV audio, install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and a model, then run `npm run captions:whisper -- recording.wav ggml-base.en.bin`. Import the resulting `recording.wav.srt`. Audio stays on your device. Imported text can go to your selected AI provider.

</details>

<details>
<summary>Develop, verify or update a local copy</summary>

```bash
git clone https://github.com/pheobepotato/readnote-atlas.git
cd readnote-atlas
npm ci
npm run check
```

`npm run check` builds the extension, checks TypeScript, runs tests and audits the release files. Run `npm run package` to create an extension ZIP in `dist/`.

For a Git checkout, run `git pull --ff-only`, `npm ci` and `npm run check`. For a ZIP installation, replace the application files in the same folder while keeping your private `.env.local`. Reload Atlas in `chrome://extensions`, refresh open tabs and restart any running helpers.

</details>

## Personal usage report

Choose **My usage** from the page translation menu or the top of Settings. Select **Enable tracking** to start a local report. This is off by default. Rank actions by count or days used, review features with no activity, and check which requests were slow or failed. Reading signals such as automatic word lookup and time with translated captions are separate from clicks. Use **Flag a problem** for a bad translation or a layout issue the tool cannot detect.

Daily totals stay in Chrome in a rolling 90-day window. Pause or clear them anytime, or export a selected period as JSON. Nothing is sent to the developer. [What is counted](PRIVACY.md#optional-personal-usage-report)

## Why I built it

When a long post ends with a wall of translated text, I lose my place. A bookmark for a whole interview leaves me searching for the minute that mattered. I built Atlas so I could check a sentence and come back to the part that made me stop.

> Translation is a reading aid, not the destination.

[Report a problem or suggest a feature](https://github.com/pheobepotato/readnote-atlas/issues). A public example, the action you took and what you expected are especially helpful. Remove private information and API keys from screenshots.

## Origins and attribution

Readnote Atlas is an independent project built from two foundations:

- [Readnote](https://github.com/pheobepotato/readnote), created by the same author, established the source-first reading philosophy, local annotation model, and Obsidian/Notion workflow.
- [YouTube Digest v1.2.0](https://github.com/zarazhangrui/youtube-digest/releases/tag/v1.2.0), created by **Zara Zhang**, provided the open-source foundation and inspiration for transcript retrieval, bilingual video study, timestamp navigation, explanations, and video notes. Portions of Atlas's video workflow code are derived from and substantially redesigned from that project under the MIT License.

Readnote Atlas is not an official YouTube Digest release and is not endorsed by Zara Zhang. Original notices remain in [LICENSE](LICENSE); project history is documented in [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md).

## Privacy and license

Read the complete data-flow description in [PRIVACY.md](PRIVACY.md). Readnote Atlas is released under the [MIT License](LICENSE).
