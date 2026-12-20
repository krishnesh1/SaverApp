import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !specifier.endsWith('.ts') && context.parentURL) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  normalizeBrowserInput,
  normalizeVideoPageUrl,
  isInstagramPostUrl,
  isInstagramUrl,
  isInstagramLoginRequiredError,
  isUnsupportedFeedUrl,
  isLikelyVideoPage,
  parseBrowserPageReport,
} = await import('../src/extractor/browserUtils.ts');
const { buildOptions, buildDirectVideoOptions, buildDirectImageOptions } = await import(
  '../src/extractor/options.ts'
);

describe('normalizeBrowserInput', () => {
  it('keeps http and https URLs unchanged', () => {
    assert.equal(normalizeBrowserInput('https://m.youtube.com/watch?v=123'), 'https://m.youtube.com/watch?v=123');
    assert.equal(normalizeBrowserInput('  http://example.com  '), 'http://example.com');
  });

  it('prepends https:// for domain-like input and uses search for queries', () => {
    assert.equal(normalizeBrowserInput('vimeo.com/12345'), 'https://vimeo.com/12345');
    assert.equal(
      normalizeBrowserInput('funny cat videos'),
      'https://www.google.com/search?q=funny%20cat%20videos',
    );
    assert.equal(normalizeBrowserInput('   '), '');
  });
});

describe('isLikelyVideoPage', () => {
  it('detects common video page URLs and direct video files', () => {
    assert.equal(isLikelyVideoPage('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), true);
    assert.equal(isLikelyVideoPage('https://m.youtube.com/shorts/abc123'), true);
    assert.equal(isLikelyVideoPage('https://www.instagram.com/reel/xyz/'), true);
    assert.equal(isLikelyVideoPage('https://www.tiktok.com/@user/video/123456'), true);
    assert.equal(isLikelyVideoPage('https://vm.tiktok.com/ZM12345/'), true);
    assert.equal(isLikelyVideoPage('https://www.facebook.com/share/r/abc123/'), true);
    assert.equal(isLikelyVideoPage('https://www.facebook.com/share/p/abc123/'), true);
    assert.equal(isLikelyVideoPage('https://www.facebook.com/photo/?fbid=12345'), true);
    assert.equal(isLikelyVideoPage('https://cdn.example.com/clip.mp4'), true);
    assert.equal(isLikelyVideoPage('https://m.youtube.com/'), false);
  });
});

describe('normalizeVideoPageUrl & isUnsupportedFeedUrl', () => {
  it('normalizes Instagram /reels/ and strips tracking params', () => {
    assert.equal(
      normalizeVideoPageUrl('https://www.instagram.com/reels/ABC123/?igsh=xyz'),
      'https://www.instagram.com/reel/ABC123/',
    );
    assert.equal(
      normalizeVideoPageUrl('https://www.tiktok.com/@creator/video/123456789?is_from_webapp=1&_r=1'),
      'https://www.tiktok.com/@creator/video/123456789',
    );
    assert.equal(
      normalizeVideoPageUrl('https://m.youtube.com/watch?v=abc123&si=tracking&t=10'),
      'https://www.youtube.com/watch?v=abc123',
    );
  });

  it('flags generic feed URLs that yt-dlp rejects as Unsupported URL', () => {
    assert.equal(isUnsupportedFeedUrl('https://www.instagram.com/'), true);
    assert.equal(isUnsupportedFeedUrl('https://www.tiktok.com/foryou'), true);
    assert.equal(isUnsupportedFeedUrl('https://www.instagram.com/reel/ABC123/'), false);
    assert.equal(isUnsupportedFeedUrl('https://www.tiktok.com/@user/video/12345'), false);
  });
});

describe('parseBrowserPageReport', () => {
  it('parses valid PAGE_STATE messages and ignores invalid payloads', () => {
    const parsed = parseBrowserPageReport(
      JSON.stringify({
        type: 'PAGE_STATE',
        url: 'https://example.com/v',
        title: 'Demo',
        hasVideo: true,
        isPlaying: true,
        activeVideoPageUrl: 'https://www.instagram.com/reel/ABC123/',
        videoUrls: ['https://cdn.example.com/a.mp4', 123],
      }),
    );
    assert.deepEqual(parsed, {
      type: 'PAGE_STATE',
      url: 'https://example.com/v',
      title: 'Demo',
      hasVideo: true,
      isPlaying: true,
      activeVideoPageUrl: 'https://www.instagram.com/reel/ABC123/',
      videoUrls: ['https://cdn.example.com/a.mp4'],
    });
    assert.equal(parseBrowserPageReport('not-json'), null);
    assert.equal(parseBrowserPageReport(JSON.stringify({ type: 'OTHER' })), null);
  });
});

describe('options builders', () => {
  it('builds server and deduplicated quality options from ExtractResult', () => {
    const opts = buildOptions('https://m.youtube.com/watch?v=abc', {
      title: 'Test',
      thumbnail: null,
      duration: 10,
      uploader: 'Channel',
      ip_locked: true,
      formats: [
        {
          format_id: '18',
          url: 'https://direct.example/360.mp4',
          ext: 'mp4',
          height: 360,
          filesize: 1048576,
          has_video: true,
          has_audio: true,
          note: null,
          headers: {},
        },
        {
          format_id: '22',
          url: 'https://direct.example/720.mp4',
          ext: 'mp4',
          height: 720,
          filesize: 2 * 1048576,
          has_video: true,
          has_audio: true,
          note: null,
          headers: {},
        },
      ],
    });
    assert.equal(opts[0].key, 'best');
    assert.equal(opts[1].key, 'mp3');
    assert.equal(opts[2].label, '720p MP4');
    assert.equal(opts[3].label, '360p MP4');
  });

  it('builds separate on-device Video and Audio options with original qualities', () => {
    const opts = buildOptions(
      'https://www.youtube.com/watch?v=abc',
      {
        title: 'HD Demo',
        thumbnail: null,
        duration: 120,
        uploader: 'Channel',
        ip_locked: false,
        formats: [
          {
            format_id: '140',
            url: 'https://direct.example/audio.m4a',
            ext: 'm4a',
            height: null,
            filesize: 2 * 1048576,
            has_video: false,
            has_audio: true,
            abr: 128,
            acodec: 'mp4a.40.2',
            note: 'medium',
            headers: {},
          },
          {
            format_id: '251',
            url: 'https://direct.example/audio.webm',
            ext: 'webm',
            height: null,
            filesize: 3 * 1048576,
            has_video: false,
            has_audio: true,
            abr: 160,
            acodec: 'opus',
            note: 'high',
            headers: {},
          },
          {
            format_id: '137',
            url: 'https://direct.example/1080.mp4',
            ext: 'mp4',
            height: 1080,
            filesize: 20 * 1048576,
            has_video: true,
            has_audio: false,
            fps: 60,
            vcodec: 'avc1.64002a',
            note: '1080p60',
            headers: {},
          },
          {
            format_id: '22',
            url: 'https://direct.example/720.mp4',
            ext: 'mp4',
            height: 720,
            filesize: 10 * 1048576,
            has_video: true,
            has_audio: true,
            fps: 30,
            vcodec: 'avc1.64001f',
            note: '720p',
            headers: {},
          },
        ],
      },
      true,
    );
    const videos = opts.filter((o) => o.kind === 'video');
    const audios = opts.filter((o) => o.kind === 'audio');
    assert.equal(videos.length, 3); // Best + 1080p60 + 720p
    assert.equal(videos[0].key, 'best');
    assert.equal(videos[1].label, '1080p60 HD MP4');
    assert.equal(videos[1].sub, '~23.0 MB · H.264 · Merged');
    assert.equal(videos[2].label, '720p HD MP4');
    assert.equal(videos[2].sub, '~10.0 MB · H.264 · Original');

    assert.equal(audios.length, 3); // WEBM 160k + M4A 128k + MP3 convert
    assert.equal(audios[0].label, 'WEBM · 160 kbps');
    assert.equal(audios[0].onDevice?.audioFormat, 'original');
    assert.equal(audios[1].label, 'M4A · 128 kbps');
    assert.equal(audios[2].key, 'mp3');
  });

  it('filters out private or non-https DOM video URLs in buildDirectVideoOptions', () => {
    const opts = buildDirectVideoOptions(
      [
        'https://cdn.example.com/movie.mp4',
        'https://cdn.example.com/movie.mp4',
        'https://127.0.0.1/private.mp4',
        'http://insecure.example.com/clip.mp4',
      ],
      'https://example.com/watch',
    );
    assert.equal(opts.length, 1);
    assert.equal(opts[0].fromUrl, 'https://cdn.example.com/movie.mp4');
    assert.equal(opts[0].ext, 'mp4');
    assert.deepEqual(opts[0].headers, { Referer: 'https://example.com/watch' });
  });

  it('builds Instagram photo-only options without bogus MP4/MP3 entries', () => {
    const opts = buildOptions(
      'https://www.instagram.com/p/ABC123/',
      {
        title: 'Photo Post',
        thumbnail: 'https://scontent.cdninstagram.com/pic1.jpg',
        duration: null,
        uploader: null,
        ip_locked: false,
        formats: [
          {
            format_id: 'ig_img_1',
            url: 'https://scontent.cdninstagram.com/pic1.jpg',
            ext: 'jpg',
            height: null,
            filesize: null,
            has_video: false,
            has_audio: false,
            is_image: true,
            note: 'Instagram Photo',
            headers: { Cookie: 'sessionid=abc' },
          },
          {
            format_id: 'ig_img_2',
            url: 'https://scontent.cdninstagram.com/pic2.webp',
            ext: 'webp',
            height: null,
            filesize: null,
            has_video: false,
            has_audio: false,
            is_image: true,
            note: 'Instagram Photo',
            headers: { Cookie: 'sessionid=abc' },
          },
        ],
      },
      true,
    );
    assert.equal(opts.length, 2);
    assert.equal(opts[0].kind, 'image');
    assert.equal(opts[0].label, 'Photo 1 (JPG)');
    assert.equal(opts[1].label, 'Photo 2 (WEBP)');
    assert.deepEqual(opts[0].headers, { Cookie: 'sessionid=abc' });
  });

  it('builds direct image options with cookies and recognizes Instagram post URLs', () => {
    assert.equal(isInstagramPostUrl('https://www.instagram.com/p/ABC123/'), true);
    assert.equal(isInstagramPostUrl('https://www.instagram.com/stories/user/123/'), true);
    assert.equal(isInstagramPostUrl('https://www.instagram.com/'), false);

    const opts = buildDirectImageOptions(
      [
        'https://scontent.cdninstagram.com/a.jpeg',
        'https://scontent.cdninstagram.com/a.jpeg',
        'http://insecure.example.com/b.jpg',
      ],
      'https://www.instagram.com/p/ABC123/',
      { Cookie: 'sessionid=xyz' },
    );
    assert.equal(opts.length, 1);
    assert.equal(opts[0].label, 'Original Photo (JPG)');
    assert.equal(opts[0].headers.Cookie, 'sessionid=xyz');
    assert.equal(opts[0].headers.Referer, 'https://www.instagram.com/p/ABC123/');

    const report = parseBrowserPageReport(
      JSON.stringify({
        type: 'PAGE_STATE',
        url: 'https://www.instagram.com/p/ABC123/',
        title: 'Post',
        hasVideo: false,
        isPlaying: false,
        activeVideoPageUrl: null,
        videoUrls: [],
        imageUrls: ['https://scontent.cdninstagram.com/a.jpg'],
      }),
    );
    assert.deepEqual(report?.imageUrls, ['https://scontent.cdninstagram.com/a.jpg']);
  });

  it('detects private/login-required Instagram errors accurately', () => {
    assert.equal(isInstagramUrl('https://www.instagram.com/p/XYZ/'), true);
    assert.equal(isInstagramUrl('https://instagr.am/reel/XYZ/'), true);
    assert.equal(isInstagramUrl('https://www.youtube.com/watch?v=123'), false);

    assert.equal(
      isInstagramLoginRequiredError('https://www.instagram.com/p/XYZ/', 'ERROR: Requested content is not available, login required'),
      true,
    );
    assert.equal(
      isInstagramLoginRequiredError('https://www.instagram.com/reel/XYZ/', 'This Instagram post is private'),
      true,
    );
    // Public photo / generic errors must NOT falsely ask to log in!
    assert.equal(
      isInstagramLoginRequiredError('https://www.instagram.com/p/XYZ/', 'No video formats found'),
      false,
    );
    assert.equal(
      isInstagramLoginRequiredError('https://www.instagram.com/p/XYZ/', 'Could not load this Instagram post'),
      false,
    );
    assert.equal(
      isInstagramLoginRequiredError('https://www.youtube.com/watch?v=123', 'Sign in to confirm'),
      false,
    );
    assert.equal(
      isInstagramLoginRequiredError('https://www.instagram.com/p/XYZ/', 'Network timed out'),
      false,
    );
  });
});
