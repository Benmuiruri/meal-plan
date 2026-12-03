// Photo resizing tests, with the canvas faked. Run with: npm test

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { resizeImage } from './image.js';

// ── resizeImage ────────────────────────────────────────────────────────
// Stub the canvas world: createImageBitmap decodes to a fixed size, the
// canvas records its dimensions and toBlob arguments.
async function withCanvasWorld({ w, h, blob = { type: 'image/jpeg' } }, run) {
  const world = { canvas: null, toBlobArgs: null, closed: false, decoded: 0 };
  globalThis.createImageBitmap = async () => {
    world.decoded++;
    return { width: w, height: h, close: () => { world.closed = true; } };
  };
  document.createElement = () => (world.canvas = {
    width: 0, height: 0,
    getContext: () => ({ drawImage: () => {} }),
    toBlob: (cb, type, quality) => { world.toBlobArgs = { type, quality }; cb(blob); },
  });
  try { await run(world); } finally {
    delete globalThis.createImageBitmap;
    delete document.createElement;
  }
  return world;
}

test('resizeImage scales a standard photo to the 400×300 pixel budget', async () => {
  await withCanvasWorld({ w: 800, h: 600 }, async (world) => {
    const out = await resizeImage({ size: 1000 });
    assert.equal(world.canvas.width, 400);
    assert.equal(world.canvas.height, 300);
    assert.equal(world.toBlobArgs.type, 'image/jpeg');
    assert.equal(out.type, 'image/jpeg');
    assert.ok(world.closed, 'bitmap memory is released');
  });
});

test('resizeImage holds extreme aspect ratios to the same pixel budget', async () => {
  await withCanvasWorld({ w: 600, h: 6000 }, async (world) => {
    await resizeImage({ size: 1000 });
    const { width, height } = world.canvas;
    assert.ok(width * height <= 400 * 300 * 1.02, `a tall screenshot must fit the budget (got ${width}×${height})`);
    assert.ok(Math.abs(height / width - 10) < 0.2, 'aspect ratio is preserved');
    assert.ok(width < 400, 'the budget, not the width, is the bound');
  });
});

test('resizeImage never upscales a small image', async () => {
  await withCanvasWorld({ w: 300, h: 200 }, async (world) => {
    await resizeImage({ size: 1000 });
    assert.equal(world.canvas.width, 300);
    assert.equal(world.canvas.height, 200);
  });
});

test('resizeImage rejects a >20MB file before decoding it', async () => {
  const world = await withCanvasWorld({ w: 800, h: 600 }, async () => {
    await assert.rejects(resizeImage({ size: 21 * 1024 * 1024 }), /too large/);
  });
  assert.equal(world.decoded, 0, 'the oversized file must never reach createImageBitmap');
});

test('resizeImage refuses a >50MP decode before allocating a canvas for it', async () => {
  await withCanvasWorld({ w: 10000, h: 6000 }, async (world) => {
    await assert.rejects(resizeImage({ size: 1000 }), /megapixels/);
    assert.equal(world.canvas, null, 'no canvas is created for a refused image');
    assert.ok(world.closed, 'the decoded bitmap is still released');
  });
});

test('resizeImage fails loudly when the canvas cannot encode', async () => {
  await withCanvasWorld({ w: 800, h: 600, blob: null }, async () => {
    await assert.rejects(resizeImage({ size: 1000 }), /process/);
  });
});
