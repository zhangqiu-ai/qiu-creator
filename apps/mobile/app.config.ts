import type { ExpoConfig } from 'expo/config';

/** Env var the TestFlight workflow sets to the next App Store Connect build number. */
export const BUILD_NUMBER_ENV = 'QC_IOS_BUILD_NUMBER';

/**
 * Expo hands us app.json as `config`. The only thing we change is `ios.buildNumber`:
 * prebuild writes it into Info.plist as a literal CFBundleVersion, so a
 * CURRENT_PROJECT_VERSION override at archive time never takes effect.
 */
export function resolveExpoConfig(
  config: ExpoConfig,
  env: Record<string, string | undefined> = process.env,
): ExpoConfig {
  const raw = env[BUILD_NUMBER_ENV];
  if (raw === undefined || raw === '') return config;
  if (!/^[1-9]\d{0,8}$/.test(raw)) {
    throw new Error(`${BUILD_NUMBER_ENV} must be a positive integer, got "${raw}"`);
  }
  return { ...config, ios: { ...config.ios, buildNumber: raw } };
}

export default ({ config }: { config: ExpoConfig }): ExpoConfig => resolveExpoConfig(config);
