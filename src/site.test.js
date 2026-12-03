// The files around the app: the page, the manifest, the icons and the focus ring. Run with: npm test

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { renderIcon } from '../tools/make-icons.mjs';

const page = readFileSync('index.html', 'utf8');
const manifestText = readFileSync('public/manifest.webmanifest', 'utf8');
const manifest = JSON.parse(manifestText);
const sources = readdirSync('src').filter((name) => !name.includes('.test.'))
  .map((name) => readFileSync(`src/${name}`, 'utf8')).join('\n');

test('the page links the manifest and an apple touch icon', () => {
  // a leading slash: the build copies the public folder as it is and puts the site's base path in front
  assert.match(page, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  assert.match(page, /<link rel="apple-touch-icon" href="\/icons\/icon-180\.png">/);
});

test('every outline declaration is a sanctioned one — the focus ring cannot be suppressed', () => {
  assert.match(sources, /:focus-visible \{ outline: 3px solid var\(--mustard\)/);
  // a closed list: an outline not on it fails, whatever it says.
  // Whitespace-insensitive, so reformatting a legitimate rule stays green.
  const squash = (s) => s.replace(/\s+/g, '');
  const sanctioned = new Set([
    'outline:3pxsolidvar(--mustard)',
    'outline-offset:2px',
    'outline-offset:-4px',
  ].map(squash));
  for (const decl of (sources + page).match(/outline[a-z-]*\s*:[^;}]*/g) ?? []) {
    assert.ok(sanctioned.has(squash(decl)), `unsanctioned outline declaration: ${decl.trim()}`);
  }
  // the ring also dies to a reset shorthand or a script assignment, neither of
  // which is an outline declaration
  assert.doesNotMatch(sources + page, /\ball\s*:\s*(unset|revert|initial|revert-layer)\b/, 'a reset shorthand would wipe the ring');
  assert.doesNotMatch(sources, /style\.outline/, 'the ring must not be assignable from script');
});

test('the manifest is standalone, relative-scoped, and every icon it names is a real PNG of its declared size', () => {
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './', 'Pages serves from a subpath — an absolute URL would escape it');
  assert.equal(manifest.scope, './');
  const metaTheme = /name="theme-color" content="([^"]+)"/.exec(page)?.[1];
  assert.equal(manifest.theme_color, metaTheme, 'the manifest and the meta tag must agree on the theme colour');
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'), 'Android needs a maskable icon');
  for (const icon of manifest.icons) {
    // icon addresses are read from where the manifest sits, so they must stay relative
    const png = readFileSync(`public/${icon.src}`);
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${icon.src} is a PNG`);
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.equal(png.readUInt32BE(16), w, `${icon.src} width matches its declaration`);
    assert.equal(png.readUInt32BE(20), h, `${icon.src} height matches its declaration`);
  }
  // iOS reads its icon from the link tag, not the manifest — check it too
  assert.equal(readFileSync('public/icons/icon-180.png').readUInt32BE(16), 180);
});

test('the app wears one name — tab, header, gate, noscript and manifest all say it', () => {
  const NAME = 'The Weekly Pot';
  assert.equal(manifest.name, NAME);
  // Android truncates launcher labels around 12 chars — the full name doesn't fit
  assert.equal(manifest.short_name, 'Weekly Pot');
  assert.ok(manifest.short_name.length <= 12, 'short_name must survive a launcher label');
  // compare the words as read, not the markup — the accent span may wrap any of them
  const words = (text, re, label) => {
    const m = re.exec(text);
    assert.ok(m, `${label} found`);
    return m[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  };
  assert.equal(words(page, /<title>([\s\S]*?)<\/title>/, 'document title'), NAME);
  assert.equal(words(sources, /<span class="brand">([\s\S]*?)<\/span>\s*<span class="save-state"/, 'header brand').toLowerCase(),
    NAME.toLowerCase());
  assert.equal(words(sources, /<div class="board-title">([\s\S]*?)<\/div>/, 'gate title').toLowerCase(), NAME.toLowerCase());
  assert.match(words(page, /<noscript>([\s\S]*?)<\/noscript>/, 'noscript fallback'), new RegExp(`^${NAME}\\b`));
  // separators optional so identifier spellings (mealshop, meal_and_shop) match;
  // the \b keeps innocent copy like "meal shopping" out
  const oldName = /meal[\s_-]*(?:&amp;|&|and)?[\s_-]*shop\b/i;
  assert.doesNotMatch(page + sources, oldName, 'no half-renamed copy left in the app');
  assert.doesNotMatch(manifestText, oldName, 'nor in the manifest');
});

test('the committed icons are pixel-identical to what tools/make-icons.mjs draws', () => {
  // compare decompressed scanlines, not files — deflate output may drift
  // across node versions while the drawing stays the same
  const rawPixels = (png) => {
    let off = 8;
    const idat = [];
    while (off < png.length) {
      const len = png.readUInt32BE(off);
      const type = png.toString('ascii', off + 4, off + 8);
      if (type === 'IDAT') idat.push(png.subarray(off + 8, off + 8 + len));
      off += 12 + len;
    }
    return inflateSync(Buffer.concat(idat));
  };
  for (const size of [180, 192, 512]) {
    const disk = readFileSync(`public/icons/icon-${size}.png`);
    assert.ok(rawPixels(disk).equals(rawPixels(renderIcon(size))),
      `icon-${size}.png is exactly what its committed source draws`);
  }
});
