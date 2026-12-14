import { describe, expect, it } from 'vitest';

import { normalizeOfficialUrl } from '../src/lib/competition-url.js';

describe('normalizeOfficialUrl', () => {
  it('lowercases the host, drops the default port and the fragment', () => {
    expect(normalizeOfficialUrl('  https://WWW.Example.ORG:443/Rules?Year=2027#dates ')).toBe(
      'https://www.example.org/Rules?Year=2027',
    );
  });

  it('keeps path and query exactly, so two editions stay distinct', () => {
    expect(normalizeOfficialUrl('https://example.org/contest/2026')).not.toBe(
      normalizeOfficialUrl('https://example.org/contest/2027'),
    );
    expect(normalizeOfficialUrl('https://example.org/c?id=1')).not.toBe(
      normalizeOfficialUrl('https://example.org/c?id=2'),
    );
  });

  it('treats a bare host and a trailing root slash as the same source', () => {
    expect(normalizeOfficialUrl('https://example.org')).toBe(normalizeOfficialUrl('https://example.org/'));
  });

  it('keeps a non-default port', () => {
    expect(normalizeOfficialUrl('https://example.org:8443/a')).toBe('https://example.org:8443/a');
  });

  it('rejects non-https URLs and credentials', () => {
    expect(() => normalizeOfficialUrl('http://example.org/')).toThrow(TypeError);
    expect(() => normalizeOfficialUrl('https://user:pw@example.org/')).toThrow(TypeError);
    expect(() => normalizeOfficialUrl('not a url')).toThrow(TypeError);
  });
});
