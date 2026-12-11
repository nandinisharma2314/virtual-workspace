import { StorageService, contentDisposition } from './storage.service.js';

describe('StorageService', () => {
  const env = { ...process.env };

  beforeEach(() => {
    for (const key of [
      'R2_ACCOUNT_ID',
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET_NAME',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_S3_BUCKET',
    ]) {
      delete process.env[key];
    }
    process.env.JWT_SECRET = 'unit-test-secret';
    process.env.NODE_ENV = 'test';
  });

  afterAll(() => {
    process.env = env;
  });

  it('builds workspace-scoped keys and rejects foreign or malformed ones', () => {
    const key = StorageService.buildKey(7, 'My Report (final).pdf');
    expect(key).toMatch(/^ws-7\/[0-9a-f-]{36}-My_Report__final_.pdf$/);
    expect(StorageService.isKeyForWorkspace(key, 7)).toBe(true);
    expect(StorageService.isKeyForWorkspace(key, 8)).toBe(false);
    expect(StorageService.isKeyForWorkspace('ws-7/../../etc/passwd', 7)).toBe(
      false,
    );
  });

  it('signs local upload URLs and verifies them', async () => {
    const storage = new StorageService();
    expect(storage.localStorageEnabled).toBe(true);
    const key = StorageService.buildKey(1, 'a.txt');
    const url = new URL(await storage.createUploadUrl(key, 'text/plain', 42));
    const p = url.searchParams;
    expect(
      storage.verifyLocalSignature(
        'upload',
        p.get('key')!,
        p.get('expires')!,
        p.get('sig')!,
        p.get('size')!,
      ),
    ).toBe(true);
    // A different size or a tampered key invalidates the signature.
    expect(
      storage.verifyLocalSignature(
        'upload',
        p.get('key')!,
        p.get('expires')!,
        p.get('sig')!,
        '43',
      ),
    ).toBe(false);
    expect(
      storage.verifyLocalSignature(
        'download',
        p.get('key')!,
        p.get('expires')!,
        p.get('sig')!,
        p.get('size')!,
      ),
    ).toBe(false);
  });

  it('encodes download file names safely', () => {
    expect(contentDisposition('résumé "v2".pdf')).toBe(
      `attachment; filename="r_sum_ _v2_.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22v2%22.pdf`,
    );
  });
});
