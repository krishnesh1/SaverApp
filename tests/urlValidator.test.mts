import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateUrl, probeMedia, buildFileName } from '../src/downloads/urlValidator.ts';

describe('validateUrl', () => {
  it('accepts valid public https URLs', () => {
    const u = validateUrl('  https://cdn.example.com/videos/sample.mp4  ');
    assert.equal(u.hostname, 'cdn.example.com');
    assert.equal(validateUrl('https://fcdownload.com/videos/sample.mp4').hostname, 'fcdownload.com');
    assert.equal(validateUrl('https://fd.example.com/videos/sample.mp4').hostname, 'fd.example.com');
  });

  it('rejects non-https protocols', () => {
    assert.throws(() => validateUrl('http://cdn.example.com/video.mp4'), /https/i);
    assert.throws(() => validateUrl('file:///etc/passwd'), /https/i);
  });

  it('rejects embedded credentials', () => {
    assert.throws(() => validateUrl('https://user:pass@cdn.example.com/video.mp4'), /credentials/i);
  });

  it('rejects localhost and private IPv4 / IPv6 ranges', () => {
    const blocked = [
      'https://localhost/video.mp4',
      'https://api.localhost/video.mp4',
      'https://printer.local/video.mp4',
      'https://internal.internal/video.mp4',
      'https://127.0.0.1/video.mp4',
      'https://10.0.0.5/video.mp4',
      'https://172.16.0.1/video.mp4',
      'https://192.168.1.10/video.mp4',
      'https://169.254.169.254/latest/meta-data',
      'https://100.64.0.1/video.mp4',
      'https://[::1]/video.mp4',
      'https://[::]/video.mp4',
      'https://[fe80::1]/video.mp4',
      'https://[fc00::1]/video.mp4',
      'https://[::ffff:127.0.0.1]/video.mp4',
      'https://[::ffff:7f00:1]/video.mp4',
    ];
    for (const url of blocked) {
      assert.throws(() => validateUrl(url), /private|local/i, `Expected block for ${url}`);
    }
  });
});

describe('buildFileName', () => {
  it('sanitizes filename and appends extension from mimeType', () => {
    const url = new URL('https://cdn.example.com/path/My%20Video%20(HD)!.mov');
    const name = buildFileName(url, 'abc123456', 'video/mp4');
    assert.equal(name, 'My_Video_HD_abc123.mp4');
  });

  it('preserves original extension for generic binary mimeType and maps document/archive types', () => {
    const isoUrl = new URL('https://cdn.example.com/releases/ubuntu-24.04.iso');
    assert.equal(
      buildFileName(isoUrl, 'abc123456', 'application/octet-stream'),
      'ubuntu-24_04_abc123.iso',
    );

    const pdfUrl = new URL('https://cdn.example.com/download?id=10');
    assert.equal(
      buildFileName(pdfUrl, 'abc123456', 'application/pdf', 'Annual Report.pdf'),
      'Annual_Report_abc123.pdf',
    );
  });
});

describe('probeMedia', () => {
  it('reads mimeType and contentLength from HEAD', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(null, {
        status: 200,
        headers: {
          'content-type': 'video/mp4; charset=utf-8',
          'content-length': '1048576',
        },
      })) as typeof fetch;

    try {
      const res = await probeMedia(new URL('https://cdn.example.com/clip.mp4'));
      assert.equal(res.mimeType, 'video/mp4');
      assert.equal(res.contentLength, 1048576);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('falls back to Range GET when HEAD returns 405', async () => {
    const origFetch = globalThis.fetch;
    const methods: string[] = [];
    globalThis.fetch = (async (_input: any, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      if (init?.method === 'HEAD') {
        return new Response(null, { status: 405 });
      }
      return new Response(new Uint8Array([0]), {
        status: 206,
        headers: {
          'content-type': 'audio/mpeg',
          'content-range': 'bytes 0-0/2048',
        },
      });
    }) as typeof fetch;

    try {
      const res = await probeMedia(new URL('https://cdn.example.com/song.mp3'));
      assert.deepEqual(methods, ['HEAD', 'GET']);
      assert.equal(res.mimeType, 'audio/mpeg');
      assert.equal(res.contentLength, 2048);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('blocks HTML webpages and files over 2 GB', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(null, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;

    try {
      await assert.rejects(() => probeMedia(new URL('https://cdn.example.com/page')), /not a direct/);

      globalThis.fetch = (async () =>
        new Response(null, {
          status: 200,
          headers: { 'content-type': 'application/xhtml+xml; charset=utf-8' },
        })) as typeof fetch;

      await assert.rejects(() => probeMedia(new URL('https://cdn.example.com/page.xhtml')), /not a direct/);

      globalThis.fetch = (async () =>
        new Response(null, {
          status: 200,
          headers: {
            'content-type': 'video/mp4',
            'content-length': String(3 * 1024 * 1024 * 1024),
          },
        })) as typeof fetch;

      await assert.rejects(() => probeMedia(new URL('https://cdn.example.com/huge.mp4')), /2 GB/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('accepts documents, archives, and generic binary files', async () => {
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(null, {
          status: 200,
          headers: {
            'content-type': 'application/pdf',
            'content-length': '51200',
          },
        })) as typeof fetch;

      const pdf = await probeMedia(new URL('https://cdn.example.com/docs/guide.pdf'));
      assert.equal(pdf.mimeType, 'application/pdf');
      assert.equal(pdf.contentLength, 51200);

      globalThis.fetch = (async () =>
        new Response(null, {
          status: 200,
          headers: {
            'content-type': 'application/x-zip-compressed',
            'content-length': '8192',
          },
        })) as typeof fetch;

      const zip = await probeMedia(new URL('https://cdn.example.com/bundle.zip'));
      assert.equal(zip.mimeType, 'application/zip');

      globalThis.fetch = (async () =>
        new Response(null, {
          status: 200,
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': '1024',
          },
        })) as typeof fetch;

      const bin = await probeMedia(new URL('https://cdn.example.com/download?id=42'));
      assert.equal(bin.mimeType, 'application/octet-stream');
      assert.equal(buildFileName(bin.finalUrl, 'abc123456', bin.mimeType), 'download_abc123.bin');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('blocks redirect to private IP via res.url validation', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      const r = new Response(null, {
        status: 200,
        headers: { 'content-type': 'video/mp4', 'content-length': '100' },
      });
      Object.defineProperty(r, 'url', { value: 'https://127.0.0.1/secret.mp4' });
      return r;
    }) as typeof fetch;

    try {
      await assert.rejects(
        () => probeMedia(new URL('https://cdn.example.com/redirect.mp4')),
        /private|local/i,
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('accepts application/octet-stream when URL or Content-Disposition has a media extension', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(null, {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': 'attachment; filename="Holiday Clip.mp4"',
          'content-length': '4096',
        },
      })) as typeof fetch;

    try {
      const res = await probeMedia(new URL('https://cdn.example.com/download?id=99'));
      assert.equal(res.mimeType, 'video/mp4');
      assert.equal(res.contentLength, 4096);
      assert.equal(res.suggestedFileName, 'Holiday Clip.mp4');
      assert.equal(
        buildFileName(res.finalUrl, 'abc123456', res.mimeType, res.suggestedFileName),
        'Holiday_Clip_abc123.mp4',
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('falls back to Range GET when HEAD returns 400', async () => {
    const origFetch = globalThis.fetch;
    const methods: string[] = [];
    globalThis.fetch = (async (_input: any, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      if (init?.method === 'HEAD') {
        return new Response(null, { status: 400 });
      }
      return new Response(new Uint8Array([0]), {
        status: 206,
        headers: {
          'content-type': 'video/mp4',
          'content-range': 'bytes 0-0/8192',
        },
      });
    }) as typeof fetch;

    try {
      const res = await probeMedia(new URL('https://cdn.example.com/signed?sig=abc'));
      assert.deepEqual(methods, ['HEAD', 'GET']);
      assert.equal(res.mimeType, 'video/mp4');
      assert.equal(res.contentLength, 8192);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
