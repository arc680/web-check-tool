#!/usr/bin/env node
import { Command } from 'commander';
import { runCapture, type BrowserName } from './capture.js';

const program = new Command();

program
  .name('web-check-tool')
  .description('複数ブラウザでのWeb動作確認補助ツール（スクリーンショット・動画記録）')
  .requiredOption('-u, --url <url>', '開始URL')
  .option(
    '-b, --browsers <list>',
    'カンマ区切りのブラウザ種別 (chromium,firefox,webkit)',
    'chromium'
  )
  .option('-o, --out <dir>', '出力先ディレクトリ', 'output')
  .option('--headless', '自動テスト用。ウィンドウを表示せずに実行する', false)
  .option('--auto-close-ms <ms>', '自動テスト用。指定ミリ秒後にウィンドウを閉じたものとして終了する')
  .parse(process.argv);

const opts = program.opts<{
  url: string;
  browsers: string;
  out: string;
  headless: boolean;
  autoCloseMs?: string;
}>();
const browserNames = opts.browsers
  .split(',')
  .map((b) => b.trim())
  .filter(Boolean) as BrowserName[];

const valid: BrowserName[] = ['chromium', 'firefox', 'webkit'];
for (const name of browserNames) {
  if (!valid.includes(name)) {
    console.error(`不明なブラウザ指定です: ${name} (chromium|firefox|webkit のいずれか)`);
    process.exit(1);
  }
}

console.log(`対象ブラウザ: ${browserNames.join(', ')}`);
console.log(`URL: ${opts.url}`);
console.log('各ブラウザウィンドウを閉じると、そのブラウザの記録が終了します。\n');

const autoCloseMs = opts.autoCloseMs !== undefined ? Number(opts.autoCloseMs) : undefined;

await Promise.all(
  browserNames.map((browserName) =>
    runCapture({
      browserName,
      url: opts.url,
      outDir: opts.out,
      headless: opts.headless,
      autoCloseMs,
    }).catch((err) => {
      console.error(`[${browserName}] エラー:`, err);
    })
  )
);

console.log('すべてのブラウザセッションが終了しました。');
