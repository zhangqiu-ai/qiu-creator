import { describe, expect, it } from 'vitest';
import { pictureSource } from '../src/renderer/image-copy.js';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SERVICE = 'http://127.0.0.1:7420';

describe('what 複製圖片 asks the main process for', () => {
  it('copies a library picture from its original, even where its thumbnail shows', () => {
    for (const src of [
      `qc-asset://thumbnail/${ID}`,
      `qc-asset://stream/${ID}`,
      `${SERVICE}/media/v1/assets/${ID}/thumbnail?exp=1&p=a&sig=b`,
      `${SERVICE}/media/v1/assets/${ID}/stream?exp=1&p=a&sig=b`,
    ])
      expect(pictureSource(src)).toEqual({ assetId: ID });
  });

  it('copies any other picture of the service from its address', () => {
    const url = `${SERVICE}/media/v1/works/${ID}/files/assets/a.png?exp=1&p=a&sig=b`;
    expect(pictureSource(url)).toEqual({ url });
  });

  it('leaves a picture only the window holds to be drawn', () => {
    expect(pictureSource('data:image/png;base64,AAAA')).toBeNull();
    expect(pictureSource('blob:file:///1234')).toBeNull();
  });
});
