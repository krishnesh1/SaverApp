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

const { extractLink } = await import('../src/downloads/linkExtractor.ts');

describe('extractLink', () => {
  it('extracts a clean https URL from shared text and strips trailing punctuation', () => {
    assert.equal(
      extractLink('Check out this video: https://cdn.example.com/clip.mp4).'),
      'https://cdn.example.com/clip.mp4',
    );
  });

  it('returns null for http, localhost, or empty input', () => {
    assert.equal(extractLink('http://cdn.example.com/clip.mp4'), null);
    assert.equal(extractLink('https://127.0.0.1/clip.mp4'), null);
    assert.equal(extractLink('just plain text'), null);
    assert.equal(extractLink(null), null);
  });
});
