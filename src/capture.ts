import { chromium, firefox, webkit, type BrowserType, type BrowserContext, type Page, type BrowserContextOptions } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import type { DeviceProfile } from './devices.js';

export type BrowserName = 'chromium' | 'firefox' | 'webkit';

export interface CaptureOptions {
  browserName: BrowserName;
  url: string;
  outDir: string;
  /** 端末種別ごとの表示確認用。viewport・userAgent等をこの内容でコンテキストに反映する。 */
  deviceName: string;
  device: DeviceProfile;
  /** 手動操作用ではなく自動テスト用。true の場合、実ウィンドウを表示しない。 */
  headless?: boolean;
  /** 自動テスト用。指定ミリ秒後に人がウィンドウを閉じたのと同じ扱いでセッションを終了する。 */
  autoCloseMs?: number;
}

// Firefoxは isMobile/hasTouch によるモバイルエミュレーションに対応していないため
// (指定するとコンテキスト生成時にエラーになる)、Firefoxではviewport/userAgent/
// deviceScaleFactorのみを反映し、isMobile/hasTouchは適用しない。
function buildContextOptions(
  browserName: BrowserName,
  device: DeviceProfile,
  storageState?: BrowserContextOptions['storageState'],
): BrowserContextOptions {
  const options: BrowserContextOptions = {
    viewport: device.viewport,
    deviceScaleFactor: device.deviceScaleFactor,
  };
  if (storageState) {
    options.storageState = storageState;
  }
  if (device.userAgent) {
    options.userAgent = device.userAgent;
  }
  if (browserName !== 'firefox') {
    options.isMobile = device.isMobile;
    options.hasTouch = device.hasTouch;
  }
  return options;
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
  const { browserName, url, outDir, deviceName, device, headless = false, autoCloseMs } = opts;
  const timestamp = formatLocalTimestamp(new Date());
  const sessionDir = path.join(outDir, browserName, deviceName, timestamp);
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
  // ただし録画ON/OFF切替時 (openSession の呼び直し) に限り、直前のコンテキストの
  // storageState をメモリ上で引き継ぎ、ログイン状態等のセッションが毎回リセット
  // されないようにする。ディスクには書き出さないため、npm start をやり直した
  // 場合や他ブラウザ/デバイスのセッションには一切引き継がれない。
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
      device: deviceName,
      file: clipName,
      url: finalUrl,
      time: new Date().toISOString(),
    });
    console.log(`[${browserName}/${deviceName}] 録画を保存しました: ${clipName}`);
  };

  let activeContext: BrowserContext | undefined;
  let activePage: Page | undefined;
  let activeRecording = false;

  // Playwright には「既存ページを継続したまま録画だけ後から開始/停止する」公式APIが無いため、
  // 録画ボタン/Alt+R が押されるたびに同じURLで新しいコンテキスト・ページに切り替えて
  // recordVideo の有無を切り替える（ページはリロードされ、フォーム入力等の状態は失われる）。
  async function openSession(
    startUrl: string,
    recording: boolean,
    onEnded: () => void,
    storageState?: BrowserContextOptions['storageState'],
  ): Promise<void> {
    const contextOptions = buildContextOptions(browserName, device, storageState);
    const context = await browser.newContext(
      recording
        ? { ...contextOptions, recordVideo: { dir: videoDir, size: device.viewport } }
        : contextOptions,
    );

    await context.exposeFunction('__wctCapture__', async (note: string, fullPage: boolean) => {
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
      await activePage.screenshot({ path: path.join(shotsDir, fileName), fullPage });
      await activePage.evaluate((prev) => {
        const panel = document.getElementById('__wct_panel__');
        if (panel) panel.style.display = prev ?? '';
      }, prevDisplay);
      appendManifest({
        type: 'screenshot',
        browser: browserName,
        device: deviceName,
        file: fileName,
        mode: fullPage ? 'full-page' : 'viewport',
        note: note ?? '',
        url: activePage.url(),
        time: new Date().toISOString(),
      });
      console.log(
        `[${browserName}/${deviceName}] screenshot (${fullPage ? 'full-page' : 'viewport'}): ${fileName}${note ? ` (${note})` : ''}`,
      );
    });

    await context.exposeFunction(
      '__wctInspect__',
      async (info: {
        tag: string;
        id: string;
        className: string;
        attributes: { name: string; value: string }[];
        text: string;
      }) => {
        const pages = context.pages();
        const activePage = pages[pages.length - 1];
        appendManifest({
          type: 'inspect',
          browser: browserName,
          device: deviceName,
          ...info,
          url: activePage?.url() ?? '',
          time: new Date().toISOString(),
        });
        const tagLabel = info.id ? `${info.tag}#${info.id}` : info.tag;
        console.log(`[${browserName}/${deviceName}] inspect: <${tagLabel}>`);
      },
    );

    await context.exposeFunction(
      '__wctHeadCheck__',
      async (elements: { tag: string; attributes: { name: string; value: string }[]; text: string }[]) => {
        const pages = context.pages();
        const activePage = pages[pages.length - 1];
        appendManifest({
          type: 'head',
          browser: browserName,
          device: deviceName,
          elements,
          url: activePage?.url() ?? '',
          time: new Date().toISOString(),
        });
        console.log(`[${browserName}/${deviceName}] head確認: ${elements.length}件（title/meta/link/base）`);
      },
    );

    await context.exposeFunction('__wctToggleRecording__', async () => {
      const pages = context.pages();
      const oldPage = pages[pages.length - 1];
      if (!oldPage) return;
      const nextUrl = oldPage.url();
      const wasRecording = recording;
      oldPage.off('close', onEnded);

      // 録画切替のためだけに新規コンテキストへ切り替わっても、Cookie/localStorage
      // 等のセッションが失われないよう、切替直前の状態を引き継ぐ。
      const storageState = await context.storageState().catch(() => undefined);

      await openSession(nextUrl, !wasRecording, onEnded, storageState);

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
      console.log(`[${browserName}/${deviceName}] 録画を開始しました。`);
    }
  }

  let resolveEnded!: () => void;
  const ended = new Promise<void>((resolve) => {
    resolveEnded = resolve;
  });

  await openSession(url, false, resolveEnded);

  console.log(`[${browserName}/${deviceName}] 起動しました。出力先: ${sessionDir}`);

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

  console.log(`[${browserName}/${deviceName}] 終了しました。`);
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
      '#__wct_panel__ button.__wct_recording__ { background: #e5484d; }' +
      '#__wct_panel__ button.__wct_inspecting__ { background: #2fbf71; }' +
      '#__wct_inspect_highlight__ {' +
      '  position: fixed; z-index: 2147483646; pointer-events: none;' +
      '  border: 2px dashed #2fbf71; box-sizing: border-box; display: none;' +
      '}' +
      '#__wct_inspect_highlight__.__wct_selected__ { border-style: solid; }' +
      '#__wct_inspect_info__ {' +
      '  position: fixed; left: 12px; top: 12px; z-index: 2147483647; max-width: 320px;' +
      '  background: rgba(20,20,20,0.9); color: #fff; padding: 10px 12px;' +
      '  border-radius: 8px; font: 12px/1.5 -apple-system,sans-serif;' +
      '  box-shadow: 0 2px 8px rgba(0,0,0,0.3); display: none; pointer-events: none;' +
      '}' +
      '#__wct_inspect_info__ .__wct_inspect_close__ {' +
      '  position: absolute; right: 6px; top: 4px; cursor: pointer; border: none;' +
      '  background: transparent; color: #fff; font-size: 13px; padding: 2px 4px;' +
      '  pointer-events: auto;' +
      '}' +
      '#__wct_inspect_info__ dt { color: #9ad; margin-top: 4px; }' +
      '#__wct_inspect_info__ dd { margin: 0; word-break: break-all; }';
    document.head.appendChild(style);

    var panel = document.createElement('div');
    panel.id = '__wct_panel__';

    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'メモ (任意)';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '📸 撮影 (Alt+S / 表示範囲のみAlt+Shift+S)';
    btn.title = 'クリックまたはAlt+S: フルページ撮影 / Shift+クリックまたはAlt+Shift+S: 表示範囲のみ撮影';

    var recBtn = document.createElement('button');
    recBtn.type = 'button';

    var inspectBtn = document.createElement('button');
    inspectBtn.type = 'button';
    inspectBtn.textContent = '🔍 要素選択 (Alt+I)';

    var headBtn = document.createElement('button');
    headBtn.type = 'button';
    headBtn.textContent = '📄 head確認 (Alt+D)';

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
    panel.appendChild(inspectBtn);
    panel.appendChild(headBtn);
    panel.appendChild(hideBtn);
    panel.style.display = 'none';
    document.documentElement.appendChild(panel);

    // インスペクタの枠線・情報パネルはパネル(__wct_panel__)の子要素にしない。
    // 撮影直前に __wct_panel__ だけを一時的に隠す処理の影響を受けないようにするため
    // （＝スクリーンショット・動画にインスペクタの内容がそのまま写り込むようにするため）。
    var highlight = document.createElement('div');
    highlight.id = '__wct_inspect_highlight__';
    document.documentElement.appendChild(highlight);

    var infoBox = document.createElement('div');
    infoBox.id = '__wct_inspect_info__';
    var infoClose = document.createElement('button');
    infoClose.type = 'button';
    infoClose.className = '__wct_inspect_close__';
    infoClose.textContent = '✕';
    var infoContent = document.createElement('div');
    infoBox.appendChild(infoClose);
    infoBox.appendChild(infoContent);
    document.documentElement.appendChild(infoBox);

    function capture(fullPage) {
      window.__wctCapture__(input.value, fullPage);
      input.value = '';
    }

    function toggleRecording() {
      recBtn.disabled = true;
      window.__wctToggleRecording__();
    }

    var inspecting = false;
    var hasSelection = false;

    function updateInspectButton() {
      inspectBtn.className = inspecting ? '__wct_inspecting__' : '';
      document.body.style.cursor = inspecting ? 'crosshair' : '';
    }

    function startInspecting() {
      inspecting = true;
      updateInspectButton();
      // 新しく選択をやり直す際は、前回選択の実線スタイルを一旦解除してホバー中プレビュー
      // (破線)に戻す。前回選択の情報パネル自体は ✕ で閉じるまで残す。
      highlight.classList.remove('__wct_selected__');
      if (!hasSelection) highlight.style.display = 'none';
    }

    function stopInspecting() {
      inspecting = false;
      updateInspectButton();
      if (!hasSelection) highlight.style.display = 'none';
    }

    function toggleInspecting() {
      if (inspecting) {
        stopInspecting();
      } else {
        startInspecting();
      }
    }

    function isOwnElement(el) {
      return !!(el && el.closest && el.closest('#__wct_panel__, #__wct_inspect_highlight__, #__wct_inspect_info__'));
    }

    function positionHighlight(el) {
      var rect = el.getBoundingClientRect();
      highlight.style.left = rect.left + 'px';
      highlight.style.top = rect.top + 'px';
      highlight.style.width = rect.width + 'px';
      highlight.style.height = rect.height + 'px';
      highlight.style.display = 'block';
    }

    function showInfo(el) {
      var attrs = Array.prototype.map.call(el.attributes, function (a) {
        return { name: a.name, value: a.value };
      });
      var text = (el.textContent || '').trim().slice(0, 200);

      var html = '<dt>tag</dt><dd>&lt;' + el.tagName.toLowerCase() + '&gt;</dd>';
      if (attrs.length) {
        html +=
          '<dt>attributes</dt><dd>' +
          attrs
            .map(function (a) {
              return a.name + '="' + a.value + '"';
            })
            .join('<br>') +
          '</dd>';
      }
      html += '<dt>text</dt><dd>' + (text || '(empty)') + '</dd>';
      infoContent.innerHTML = '<dl style="margin:0">' + html + '</dl>';
      infoBox.style.display = 'block';
      infoBox.dataset.mode = 'element';

      window.__wctInspect__({
        tag: el.tagName.toLowerCase(),
        id: el.id || '',
        className: (el.className && el.className.toString) ? el.className.toString() : '',
        attributes: attrs,
        text: text,
      });
    }

    // title/meta/link/base はページ上に見た目を持たないため、クリック選択の
    // 対象にはできない。ボタン/Alt+D で document.head の内容をまとめて表示する。
    var HEAD_TAGS = ['title', 'meta', 'link', 'base'];

    function collectHeadInfo() {
      var els = Array.prototype.filter.call(document.head.children, function (el) {
        return HEAD_TAGS.indexOf(el.tagName.toLowerCase()) !== -1;
      });
      return els.map(function (el) {
        var attrs = Array.prototype.map.call(el.attributes, function (a) {
          return { name: a.name, value: a.value };
        });
        var tag = el.tagName.toLowerCase();
        var text = tag === 'title' ? (el.textContent || '').trim() : '';
        return { tag: tag, attributes: attrs, text: text };
      });
    }

    function showHeadInfo() {
      highlight.style.display = 'none';
      highlight.classList.remove('__wct_selected__');

      var items = collectHeadInfo();
      var html = items
        .map(function (item) {
          var details = item.attributes
            .map(function (a) {
              return a.name + '="' + a.value + '"';
            })
            .join('<br>');
          if (item.text) {
            details = (details ? details + '<br>' : '') + 'text: ' + item.text;
          }
          return '<dt>&lt;' + item.tag + '&gt;</dt><dd>' + (details || '(no attributes)') + '</dd>';
        })
        .join('');
      infoContent.innerHTML =
        '<dl style="margin:0">' + (html || '<dd>(title/meta/link/base が見つかりません)</dd>') + '</dl>';
      infoBox.style.display = 'block';
      infoBox.dataset.mode = 'head';
      hasSelection = true;

      window.__wctHeadCheck__(items);
    }

    function toggleHeadInfo() {
      if (inspecting) stopInspecting();
      if (hasSelection && infoBox.dataset.mode === 'head') {
        hideInfo();
      } else {
        showHeadInfo();
      }
    }

    function hideInfo() {
      hasSelection = false;
      delete infoBox.dataset.mode;
      infoBox.style.display = 'none';
      highlight.style.display = 'none';
      highlight.classList.remove('__wct_selected__');
    }

    function onMouseMove(e) {
      if (!inspecting) return;
      var el = e.target;
      if (isOwnElement(el)) return;
      positionHighlight(el);
    }

    function onPick(e) {
      if (!inspecting) return;
      var el = e.target;
      if (isOwnElement(el)) return;
      e.preventDefault();
      e.stopPropagation();
      hasSelection = true;
      positionHighlight(el);
      highlight.classList.add('__wct_selected__');
      showInfo(el);
      inspecting = false;
      updateInspectButton();
    }

    // 非表示中は動画に何も写り込まないよう、代替アイコン等は一切表示しない。
    // 再表示は Alt+H のみで行う（隠した時点でクリック可能な要素が無くなるため）。
    function setHidden(hidden) {
      panel.style.display = hidden ? 'none' : 'flex';
    }

    function toggleHidden() {
      setHidden(panel.style.display !== 'none');
    }

    btn.addEventListener('click', function (e) {
      capture(!e.shiftKey);
    });
    recBtn.addEventListener('click', toggleRecording);
    inspectBtn.addEventListener('click', toggleInspecting);
    headBtn.addEventListener('click', toggleHeadInfo);
    hideBtn.addEventListener('click', function () {
      setHidden(true);
    });
    infoClose.addEventListener('click', hideInfo);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('click', onPick, true);
    document.addEventListener('keydown', function (e) {
      if (e.altKey && e.code === 'KeyS') {
        e.preventDefault();
        capture(!e.shiftKey);
      } else if (e.altKey && e.code === 'KeyH') {
        e.preventDefault();
        toggleHidden();
      } else if (e.altKey && e.code === 'KeyR') {
        e.preventDefault();
        toggleRecording();
      } else if (e.altKey && e.code === 'KeyI') {
        e.preventDefault();
        toggleInspecting();
      } else if (e.altKey && e.code === 'KeyD') {
        e.preventDefault();
        toggleHeadInfo();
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
