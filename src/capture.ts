import { chromium, firefox, webkit, type BrowserType, type BrowserContext, type Page } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';

export type BrowserName = 'chromium' | 'firefox' | 'webkit';

export interface CaptureOptions {
  browserName: BrowserName;
  url: string;
  outDir: string;
  /** 手動操作用ではなく自動テスト用。true の場合、実ウィンドウを表示しない。 */
  headless?: boolean;
  /** 自動テスト用。指定ミリ秒後に人がウィンドウを閉じたのと同じ扱いでセッションを終了する。 */
  autoCloseMs?: number;
}

const engines: Record<BrowserName, BrowserType> = { chromium, firefox, webkit };

function formatLocalTimestamp(date: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}` +
    `-${pad(date.getMilliseconds(), 3)}`
  );
}

export async function runCapture(opts: CaptureOptions): Promise<void> {
  const { browserName, url, outDir, headless = false, autoCloseMs } = opts;
  const timestamp = formatLocalTimestamp(new Date());
  const sessionDir = path.join(outDir, browserName, timestamp);
  const shotsDir = path.join(sessionDir, 'screenshots');
  const videoDir = path.join(sessionDir, 'video');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.mkdirSync(videoDir, { recursive: true });

  const manifestPath = path.join(sessionDir, 'manifest.jsonl');
  const appendManifest = (entry: Record<string, unknown>) => {
    fs.appendFileSync(manifestPath, `${JSON.stringify(entry)}\n`);
  };

  const engine = engines[browserName];

  // Cookie等のプロファイル情報をディスクに残さないよう、永続プロファイル
  // (launchPersistentContext) ではなく使い捨てコンテキストを使う。
  const browser = await engine.launch({ headless });

  let shotCount = 0;
  let clipCount = 0;

  const saveClip = async (context: BrowserContext, page: Page): Promise<void> => {
    const finalUrl = page.url();
    const video = page.video();
    await context.close().catch(() => {});
    if (!video) return;
    clipCount += 1;
    const clipName = `clip-${String(clipCount).padStart(3, '0')}.webm`;
    const from = await video.path();
    fs.renameSync(from, path.join(videoDir, clipName));
    appendManifest({
      type: 'video',
      browser: browserName,
      file: clipName,
      url: finalUrl,
      time: new Date().toISOString(),
    });
    console.log(`[${browserName}] 録画を保存しました: ${clipName}`);
  };

  let activeContext: BrowserContext | undefined;
  let activePage: Page | undefined;
  let activeRecording = false;

  // Playwright には「既存ページを継続したまま録画だけ後から開始/停止する」公式APIが無いため、
  // 録画ボタン/Alt+R が押されるたびに同じURLで新しいコンテキスト・ページに切り替えて
  // recordVideo の有無を切り替える（ページはリロードされ、フォーム入力等の状態は失われる）。
  async function openSession(startUrl: string, recording: boolean, onEnded: () => void): Promise<void> {
    const context = await browser.newContext(
      recording
        ? {
            viewport: { width: 1280, height: 800 },
            recordVideo: { dir: videoDir, size: { width: 1280, height: 800 } },
          }
        : { viewport: { width: 1280, height: 800 } },
    );

    await context.exposeFunction('__wctCapture__', async (note: string) => {
      shotCount += 1;
      const fileName = `shot-${String(shotCount).padStart(3, '0')}.png`;
      const pages = context.pages();
      const activePage = pages[pages.length - 1];
      if (!activePage) return;
      const prevDisplay = await activePage.evaluate(() => {
        const panel = document.getElementById('__wct_panel__');
        if (!panel) return null;
        const prev = panel.style.display;
        panel.style.display = 'none';
        return prev;
      });
      await activePage.screenshot({ path: path.join(shotsDir, fileName), fullPage: true });
      await activePage.evaluate((prev) => {
        const panel = document.getElementById('__wct_panel__');
        if (panel) panel.style.display = prev ?? '';
      }, prevDisplay);
      appendManifest({
        type: 'screenshot',
        browser: browserName,
        file: fileName,
        note: note ?? '',
        url: activePage.url(),
        time: new Date().toISOString(),
      });
      console.log(`[${browserName}] screenshot: ${fileName}${note ? ` (${note})` : ''}`);
    });

    await context.exposeFunction('__wctToggleRecording__', async () => {
      const pages = context.pages();
      const oldPage = pages[pages.length - 1];
      if (!oldPage) return;
      const nextUrl = oldPage.url();
      const wasRecording = recording;
      oldPage.off('close', onEnded);

      await openSession(nextUrl, !wasRecording, onEnded);

      if (wasRecording) {
        await saveClip(context, oldPage);
      } else {
        await context.close().catch(() => {});
      }
    });

    await context.addInitScript({ content: buildToolbarScript(recording) });

    const page = await context.newPage();
    page.on('close', onEnded);
    await page.goto(startUrl);

    activeContext = context;
    activePage = page;
    activeRecording = recording;

    if (recording) {
      console.log(`[${browserName}] 録画を開始しました。`);
    }
  }

  let resolveEnded!: () => void;
  const ended = new Promise<void>((resolve) => {
    resolveEnded = resolve;
  });

  await openSession(url, false, resolveEnded);

  console.log(`[${browserName}] 起動しました。出力先: ${sessionDir}`);

  if (autoCloseMs !== undefined) {
    setTimeout(resolveEnded, autoCloseMs);
  }

  // 使い捨てコンテキストは持続プロファイルと異なり、ウィンドウを閉じても
  // ブラウザプロセスが自動終了しないため、ページ側のクローズを合図に
  // 明示的に context/browser を閉じる（録画中に閉じた場合はそのクリップも確定させる）。
  await ended;
  if (activeContext && activePage) {
    if (activeRecording) {
      await saveClip(activeContext, activePage);
    } else {
      await activeContext.close().catch(() => {});
    }
  }
  await browser.close().catch(() => {});

  console.log(`[${browserName}] 終了しました。`);
}

// addInitScript に渡す前提で、tsx/esbuild によるヘルパー注入 (__name 等) を避けるため
// TypeScript 関数ではなく生の JS 文字列として保持する。document.head が存在する
// 保証がない実行タイミングのため、DOMContentLoaded を待ってから注入する。
function buildToolbarScript(recording: boolean): string {
  return `var __WCT_RECORDING__ = ${recording ? 'true' : 'false'};\n${TOOLBAR_SCRIPT_BODY}`;
}

const TOOLBAR_SCRIPT_BODY = `
(function () {
  function inject() {
    if (window.__wctInjected__) return;
    window.__wctInjected__ = true;

    var style = document.createElement('style');
    style.textContent =
      '#__wct_panel__ {' +
      '  position: fixed; right: 12px; bottom: 12px; z-index: 2147483647;' +
      '  background: rgba(20,20,20,0.85); color: #fff; padding: 8px;' +
      '  border-radius: 8px; font: 12px/1.4 -apple-system,sans-serif;' +
      '  display: flex; gap: 6px; align-items: center; box-shadow: 0 2px 8px rgba(0,0,0,0.3);' +
      '}' +
      '#__wct_panel__ input {' +
      '  width: 140px; font-size: 12px; padding: 4px 6px; border-radius: 4px; border: none;' +
      '}' +
      '#__wct_panel__ button {' +
      '  cursor: pointer; border: none; border-radius: 4px; padding: 5px 10px;' +
      '  background: #4f8cff; color: #fff; font-size: 12px;' +
      '}' +
      '#__wct_panel__ button:active { background: #3a6fd6; }' +
      '#__wct_panel__ button.__wct_recording__ { background: #e5484d; }';
    document.head.appendChild(style);

    var panel = document.createElement('div');
    panel.id = '__wct_panel__';

    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'メモ (任意)';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '📸 撮影 (Alt+S)';

    var recBtn = document.createElement('button');
    recBtn.type = 'button';

    var hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.textContent = '🙈 隠す (Alt+H)';

    function renderRecBtn() {
      if (window.__WCT_RECORDING__) {
        recBtn.textContent = '⏹ 録画終了 (Alt+R)';
        recBtn.className = '__wct_recording__';
      } else {
        recBtn.textContent = '🔴 録画開始 (Alt+R)';
        recBtn.className = '';
      }
    }
    renderRecBtn();

    panel.appendChild(input);
    panel.appendChild(btn);
    panel.appendChild(recBtn);
    panel.appendChild(hideBtn);
    panel.style.display = 'none';
    document.documentElement.appendChild(panel);

    function capture() {
      window.__wctCapture__(input.value);
      input.value = '';
    }

    function toggleRecording() {
      recBtn.disabled = true;
      window.__wctToggleRecording__();
    }

    // 非表示中は動画に何も写り込まないよう、代替アイコン等は一切表示しない。
    // 再表示は Alt+H のみで行う（隠した時点でクリック可能な要素が無くなるため）。
    function setHidden(hidden) {
      panel.style.display = hidden ? 'none' : 'flex';
    }

    function toggleHidden() {
      setHidden(panel.style.display !== 'none');
    }

    btn.addEventListener('click', capture);
    recBtn.addEventListener('click', toggleRecording);
    hideBtn.addEventListener('click', function () {
      setHidden(true);
    });
    document.addEventListener('keydown', function (e) {
      if (e.altKey && e.code === 'KeyS') {
        e.preventDefault();
        capture();
      } else if (e.altKey && e.code === 'KeyH') {
        e.preventDefault();
        toggleHidden();
      } else if (e.altKey && e.code === 'KeyR') {
        e.preventDefault();
        toggleRecording();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inject);
  } else {
    inject();
  }
})();
`;
