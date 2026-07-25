import { describe, it, expect } from 'vitest';
import { join, resolve, sep } from 'path';
import { resolveStaticPath } from './dashboard.js';

const root = resolve(sep, 'srv', 'dashboard', 'dist');

describe('resolveStaticPath', () => {
  it('serves index.html for the site root', () => {
    expect(resolveStaticPath(root, '/')).toBe(join(root, 'index.html'));
  });

  it('resolves a normal asset path', () => {
    expect(resolveStaticPath(root, '/assets/index.js')).toBe(join(root, 'assets', 'index.js'));
  });

  it('ignores the query string and hash', () => {
    // `join(root, req.url)` kept `?v=1` in the filename, so every cache-busted
    // asset fell through to the SPA fallback and was served as HTML.
    expect(resolveStaticPath(root, '/assets/index.js?v=1')).toBe(join(root, 'assets', 'index.js'));
    expect(resolveStaticPath(root, '/assets/index.js#top')).toBe(join(root, 'assets', 'index.js'));
  });

  it('never resolves outside the served directory', () => {
    // The security property that matters: whatever the input, the result is
    // either refused or contained by root.
    for (const url of [
      '/../../../../etc/passwd',
      '/../secrets.env',
      '/assets/../../../etc/passwd',
      '/%2e%2e/%2e%2e/etc/passwd',
      '/..%2f..%2fetc%2fpasswd',
      '/....//....//etc/passwd',
      '/..\\..\\windows\\win.ini',
    ]) {
      const resolved = resolveStaticPath(root, url);
      if (resolved !== null) {
        expect(resolved.startsWith(root + sep), `${url} escaped to ${resolved}`).toBe(true);
      }
    }
  });

  it('refuses traversal that survives URL normalization', () => {
    // The URL parser collapses literal `..` and `%2e%2e`, but leaves `%2f`
    // encoded — these only become traversal once decoded, so the explicit
    // `..`-segment check is what stops them.
    expect(resolveStaticPath(root, '/..%2f..%2fetc%2fpasswd')).toBeNull();
    expect(resolveStaticPath(root, '/assets%2f..%2f..%2fsecrets.env')).toBeNull();
  });

  it('refuses malformed percent-encoding rather than throwing', () => {
    expect(resolveStaticPath(root, '/%E0%A4%A')).toBeNull();
  });

  it('refuses NUL bytes', () => {
    expect(resolveStaticPath(root, '/index.html%00.png')).toBeNull();
  });

  it('does not confuse a sibling directory sharing the root prefix', () => {
    // `startsWith(root)` without a separator would accept `/srv/dashboard/dist-private`.
    const resolved = resolveStaticPath(root, '/../dist-private/secret.txt');
    expect(resolved === null || resolved.startsWith(root + sep)).toBe(true);
    expect(resolved).not.toBe(resolve(root, '..', 'dist-private', 'secret.txt'));
  });
});
