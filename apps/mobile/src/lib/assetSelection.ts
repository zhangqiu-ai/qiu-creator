import type { AssetRecord } from '@qiu-creator/contracts';

type Source = { asset: AssetRecord } | { uri: string; filename: string };
type Insert = (asset: AssetRecord) => Promise<void>;
type Upload = (uri: string, filename: string) => Promise<AssetRecord>;

export function selectImage(source: Source) {
  let asset = 'asset' in source ? source.asset : undefined;
  let busy = false;
  let conflict = false;
  let finished = false;

  return {
    source,
    get uploaded() {
      return asset !== undefined;
    },
    get conflict() {
      return conflict;
    },
    cancel() {
      if (!busy) finished = true;
    },
    async confirm(upload: Upload, insert: Insert): Promise<boolean> {
      if (busy || conflict || finished) return false;
      busy = true;
      try {
        // Retain a successful upload even if the subsequent revision check fails.
        if (!asset && 'uri' in source) asset = await upload(source.uri, source.filename);
        if (!asset) return false;
        await insert(asset);
        finished = true;
        return true;
      } catch (err) {
        conflict =
          asset !== undefined && err instanceof Error && 'status' in err && err.status === 409;
        throw err;
      } finally {
        busy = false;
      }
    },
    async reload(onReload: () => Promise<void>) {
      if (busy || !conflict || finished) return;
      busy = true;
      try {
        await onReload();
        conflict = false;
      } finally {
        busy = false;
      }
    },
  };
}
