// public/robots.txt is a static file (served automatically by server.js's
// express.static(public/) -- see server.js), not generated code, so there's
// nothing to unit-test about HOW it's produced. This is a regression guard
// against the content itself silently drifting (a typo'd bot name, a
// missing Disallow, a wrong Sitemap URL) since nothing else would catch that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const robotsTxt = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'robots.txt'), 'utf8');

test('robots.txt: allows crawling by default', () => {
  assert.match(robotsTxt, /User-agent: \*\nAllow: \//);
});

for (const bot of ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot']) {
  test(`robots.txt: explicitly allows ${bot}`, () => {
    assert.match(robotsTxt, new RegExp(`User-agent: ${bot}\\nAllow: /`));
  });
}

test('robots.txt: disallows API, auth, and admin/editor routes', () => {
  assert.match(robotsTxt, /Disallow: \/api\//);
  assert.match(robotsTxt, /Disallow: \/auth\//);
  assert.match(robotsTxt, /Disallow: \/my-pages\.html/);
  assert.match(robotsTxt, /Disallow: \/admin\.html/);
  assert.match(robotsTxt, /Disallow: \/admin-mto\.html/);
  // The login/create-page tool -- real marketing content for this exact
  // URL lives at the homepage now, this is just the app shell behind it.
  assert.match(robotsTxt, /Disallow: \/create\.html/);
});

test('robots.txt: never disallows the homepage or landing pages', () => {
  assert.doesNotMatch(robotsTxt, /Disallow: \/\n/);
  assert.doesNotMatch(robotsTxt, /Disallow: \/p\//);
});

test('robots.txt: the Disallow rules live in the same "User-agent: *" group as its Allow: /, not a second group or another bot\'s', () => {
  assert.match(robotsTxt, /User-agent: \*\nAllow: \/\nDisallow: \/api\//);
  // Exactly one "*" group -- a second one (even spec-compliant) risks a
  // parser attaching the Disallow lines to whatever group precedes it,
  // which is the exact bug this replaces.
  assert.equal(robotsTxt.match(/^User-agent: \*$/gm)?.length, 1);
});

for (const bot of ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot']) {
  test(`robots.txt: ${bot}'s group has no Disallow rules of its own`, () => {
    const group = robotsTxt.split(new RegExp(`User-agent: ${bot}\\n`))[1]?.split(/\n\n/)[0];
    assert.doesNotMatch(group ?? '', /Disallow:/);
  });
}

test('robots.txt: points at the real production sitemap as its last line', () => {
  const lines = robotsTxt.trim().split('\n');
  assert.equal(lines.at(-1), 'Sitemap: https://launchnestai.com/sitemap.xml');
});
