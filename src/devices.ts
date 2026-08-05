import fs from 'node:fs';
import path from 'node:path';

export interface DeviceProfile {
  label: string;
  /** null の場合、そのブラウザエンジンのデフォルトUAをそのまま使う。 */
  userAgent: string | null;
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
}

export type DeviceConfig = Record<string, DeviceProfile>;

const DEFAULT_PROFILE: DeviceProfile = {
  label: 'Desktop',
  userAgent: null,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};

export function loadDeviceConfig(configPath: string): DeviceConfig {
  const resolved = path.resolve(configPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`デバイス設定ファイルが見つかりません: ${resolved}`);
  }

  let raw: string;
  try {
    raw = fs.readFileSync(resolved, 'utf-8');
  } catch (err) {
    throw new Error(`デバイス設定ファイルを読み込めません: ${resolved}\n${(err as Error).message}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`デバイス設定ファイルのJSONが不正です: ${resolved}\n${(err as Error).message}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`デバイス設定ファイルの形式が不正です（{ "デバイス名": {...} } の形式が必要）: ${resolved}`);
  }

  const config: DeviceConfig = {};
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    config[name] = normalizeProfile(name, value, resolved);
  }

  if (!('desktop' in config)) {
    config.desktop = DEFAULT_PROFILE;
  }

  return config;
}

function normalizeProfile(name: string, value: unknown, configPath: string): DeviceProfile {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`デバイス設定 "${name}" の形式が不正です: ${configPath}`);
  }
  const v = value as Record<string, unknown>;

  const viewport = v.viewport as Record<string, unknown> | undefined;
  if (viewport !== undefined && (typeof viewport.width !== 'number' || typeof viewport.height !== 'number')) {
    throw new Error(`デバイス設定 "${name}" の viewport は { "width": number, "height": number } が必要です: ${configPath}`);
  }

  if (v.userAgent !== undefined && v.userAgent !== null && typeof v.userAgent !== 'string') {
    throw new Error(`デバイス設定 "${name}" の userAgent は文字列またはnullが必要です: ${configPath}`);
  }

  return {
    label: typeof v.label === 'string' ? v.label : name,
    userAgent: (v.userAgent as string | null | undefined) ?? DEFAULT_PROFILE.userAgent,
    viewport: viewport ? { width: viewport.width as number, height: viewport.height as number } : DEFAULT_PROFILE.viewport,
    deviceScaleFactor: typeof v.deviceScaleFactor === 'number' ? v.deviceScaleFactor : DEFAULT_PROFILE.deviceScaleFactor,
    isMobile: typeof v.isMobile === 'boolean' ? v.isMobile : DEFAULT_PROFILE.isMobile,
    hasTouch: typeof v.hasTouch === 'boolean' ? v.hasTouch : DEFAULT_PROFILE.hasTouch,
  };
}

export function resolveDeviceProfile(config: DeviceConfig, name: string): DeviceProfile {
  const profile = config[name];
  if (!profile) {
    const available = Object.keys(config).join(', ');
    throw new Error(`不明なデバイス指定です: ${name} (設定済みのデバイス: ${available})`);
  }
  return profile;
}
