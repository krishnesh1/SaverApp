import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractApkDownloadUrl,
  isNewerVersion,
  parseVersion,
  resolveUpdateFromRelease,
} from '../src/utils/version.ts';

describe('version comparison', () => {
  it('parses semver strings with optional v prefix', () => {
    assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
    assert.deepEqual(parseVersion('1.0.2-beta'), [1, 0, 2]);
    assert.deepEqual(parseVersion('2.1'), [2, 1]);
  });

  it('detects strictly newer releases correctly', () => {
    assert.equal(isNewerVersion('1.0.3', '1.0.2'), true);
    assert.equal(isNewerVersion('v1.1.0', '1.0.9'), true);
    assert.equal(isNewerVersion('2.0.0', '1.9.9'), true);
    assert.equal(isNewerVersion('1.0.2', '1.0.2'), false);
    assert.equal(isNewerVersion('1.0.1', '1.0.2'), false);
  });
});

describe('release update resolution', () => {
  it('prefers SaverApp.apk and falls back to any valid HTTPS apk asset', () => {
    const preferred = extractApkDownloadUrl([
      {
        name: 'app-release.apk',
        browser_download_url: 'https://github.com/krishnesh1/SaverApp/releases/download/v1.0.3/app-release.apk',
      },
      {
        name: 'SaverApp.apk',
        browser_download_url: 'https://github.com/krishnesh1/SaverApp/releases/download/v1.0.3/SaverApp.apk',
      },
    ]);
    assert.equal(
      preferred,
      'https://github.com/krishnesh1/SaverApp/releases/download/v1.0.3/SaverApp.apk',
    );

    const fallback = extractApkDownloadUrl([
      { name: 'notes.txt', browser_download_url: 'https://example.com/notes.txt' },
      { name: 'SaverApp-arm64.apk', browser_download_url: 'https://example.com/SaverApp-arm64.apk' },
    ]);
    assert.equal(fallback, 'https://example.com/SaverApp-arm64.apk');
  });

  it('rejects non-HTTPS or missing APK assets', () => {
    assert.equal(extractApkDownloadUrl([]), null);
    assert.equal(
      extractApkDownloadUrl([{ name: 'SaverApp.apk', browser_download_url: 'http://example.com/SaverApp.apk' }]),
      null,
    );
    assert.equal(
      extractApkDownloadUrl([{ name: 'source.zip', browser_download_url: 'https://example.com/source.zip' }]),
      null,
    );
  });

  it('skips newer releases that have no uploaded APK (prevents 404 lockout)', () => {
    const result = resolveUpdateFromRelease(
      { tag_name: 'V1.0.3', draft: false, prerelease: false, assets: [], body: '' },
      '1.0.2',
    );
    assert.equal(result, null);
  });

  it('returns update info for valid newer release with APK asset and handles uppercase V', () => {
    const result = resolveUpdateFromRelease(
      {
        tag_name: 'V1.0.3',
        draft: false,
        prerelease: false,
        body: '  Bug fixes and improvements.  ',
        assets: [
          {
            name: 'SaverApp.apk',
            browser_download_url: 'https://github.com/krishnesh1/SaverApp/releases/download/V1.0.3/SaverApp.apk',
          },
        ],
      },
      '1.0.2',
    );
    assert.deepEqual(result, {
      latestVersion: '1.0.3',
      currentVersion: '1.0.2',
      downloadUrl: 'https://github.com/krishnesh1/SaverApp/releases/download/V1.0.3/SaverApp.apk',
      notes: 'Bug fixes and improvements.',
    });
  });

  it('ignores drafts, prereleases, and non-newer tags', () => {
    const asset = [
      { name: 'SaverApp.apk', browser_download_url: 'https://example.com/SaverApp.apk' },
    ];
    assert.equal(resolveUpdateFromRelease({ tag_name: 'v1.0.4', draft: true, assets: asset }, '1.0.3'), null);
    assert.equal(resolveUpdateFromRelease({ tag_name: 'v1.0.4', prerelease: true, assets: asset }, '1.0.3'), null);
    assert.equal(resolveUpdateFromRelease({ tag_name: 'v1.0.3', assets: asset }, '1.0.3'), null);
  });
});
