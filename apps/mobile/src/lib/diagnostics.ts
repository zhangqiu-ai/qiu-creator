export function versionLabel(
  version: string | null,
  build: string | null,
  unknown: string,
): string {
  return [
    version?.trim() ? 'v' + version.trim() : unknown,
    '(' + (build?.trim() || unknown) + ')',
  ].join(' ');
}
