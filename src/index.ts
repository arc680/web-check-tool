#!/usr/bin/env node
import { Command } from 'commander';
import { runCapture, type BrowserName } from './capture.js';
import { loadDeviceConfig, resolveDeviceProfile, type DeviceConfig } from './devices.js';

const program = new Command();

program
  .name('web-check-tool')
  .description('複数ブラウザ・複数デバイス種別でのWeb動作確認補助ツール（スクリーンショット・動画記録）')
  .requiredOption('-u, --url <url>', '開始URL')
  .option(
    '-b, --browsers <list>',
    'カンマ区切りのブラウザ種別 (chromium,firefox,webkit)',
    'chromium'
  )
  .option(
    '-d, --devices <list>',
    'カンマ区切りのデバイス種別（--device-config で指定した設定ファイルのキー）',
    'desktop'
  )
  .option('--device-config <path>', 'デバイス種別の設定ファイル (JSON)', 'devices.config.json')
  .option('-o, --out <dir>', '出力先ディレクトリ', 'output')
  .option('--headless', '自動テスト用。ウィンドウを表示せずに実行する', false)
  .option('--auto-close-ms <ms>', '自動テスト用。指定ミリ秒後にウィンドウを閉じたものとして終了する')
  .parse(process.argv);

const opts = program.opts<{
  url: string;
  browsers: string;
  devices: string;
  deviceConfig: string;
  out: string;
  headless: boolean;
  autoCloseMs?: string;
}>();
const browserNames = opts.browsers
  .split(',')
  .map((b) => b.trim())
  .filter(Boolean) as BrowserName[];
const deviceNames = opts.devices
  .split(',')
  .map((d) => d.trim())
  .filter(Boolean);

const valid: BrowserName[] = ['chromium', 'firefox', 'webkit'];
for (const name of browserNames) {
  if (!valid.includes(name)) {
    console.error(`不明なブラウザ指定です: ${name} (chromium|firefox|webkit のいずれか)`);
    process.exit(1);
  }
}

let deviceConfig: DeviceConfig;
try {
  deviceConfig = loadDeviceConfig(opts.deviceConfig);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

try {
  for (const name of deviceNames) {
    resolveDeviceProfile(deviceConfig, name);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

console.log(`対象ブラウザ: ${browserNames.join(', ')}`);
console.log(`対象デバイス: ${deviceNames.join(', ')}`);
console.log(`URL: ${opts.url}`);
console.log('各ブラウザウィンドウを閉じると、そのブラウザの記録が終了します。\n');

const autoCloseMs = opts.autoCloseMs !== undefined ? Number(opts.autoCloseMs) : undefined;

const sessions = browserNames.flatMap((browserName) =>
  deviceNames.map((deviceName) => ({ browserName, deviceName }))
);

await Promise.all(
  sessions.map(({ browserName, deviceName }) =>
    runCapture({
      browserName,
      url: opts.url,
      outDir: opts.out,
      deviceName,
      device: resolveDeviceProfile(deviceConfig, deviceName),
      headless: opts.headless,
      autoCloseMs,
    }).catch((err) => {
      console.error(`[${browserName}/${deviceName}] エラー:`, err);
    })
  )
);

console.log('すべてのブラウザセッションが終了しました。');
