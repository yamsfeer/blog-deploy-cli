const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { isModified } = require('../bin/diff');
const { bodyHashOf, metaHashOf, sha256 } = require('../bin/manifest');
const { tmpDir, write, copyFixture, cleanup } = require('./helpers');

const SOURCE = [
  '---',
  'title: Note',
  'date: 2026-12-11',
  '---',
  '',
  'Hello world.',
  '',
  '![red](red.png)',
  '',
].join('\n');

const DEPLOYED = [
  '---',
  'title: Note',
  'date: 2026-12-11',
  'status: published',
  '---',
  '',
  'Hello world.',
  '',
  '![red](assets/note/red.webp)',
  '',
].join('\n');

function setup({ withManifest = true } = {}) {
  const root = tmpDir();
  const vault = path.join(root, 'vault');
  const deploy = path.join(root, 'deploy');
  const source = write(path.join(vault, 'note.md'), SOURCE);
  const image = copyFixture('images/red.png', path.join(vault, 'red.png'));
  write(path.join(deploy, 'posts', 'note.md'), DEPLOYED);

  if (withManifest) {
    write(
      path.join(deploy, 'posts', '.blog-manifest.json'),
      JSON.stringify(
        {
          version: 1,
          articles: {
            'note.md': {
              v: 1,
              body: bodyHashOf(SOURCE),
              meta: metaHashOf(SOURCE),
              images: { 'red.png': sha256(fs.readFileSync(image)) },
            },
          },
        },
        null,
        2,
      ),
    );
  }

  return { root, vault, deploy, source, image };
}

test('isModified: 有基线且正文/图片都没变 → 未修改', () => {
  const { root, vault, deploy, source } = setup();
  try {
    assert.equal(isModified(source, deploy, 'note.md', vault), false);
  } finally {
    cleanup(root);
  }
});

test('isModified: 只改 title → 已修改（站点会显示新标题）', () => {
  const { root, vault, deploy, source } = setup();
  try {
    write(source, SOURCE.replace('title: Note', 'title: New Title'));
    assert.equal(isModified(source, deploy, 'note.md', vault), true);
  } finally {
    cleanup(root);
  }
});

test('isModified: 只改发布流程维护的 status/updated_at → 未修改', () => {
  const { root, vault, deploy, source } = setup();
  try {
    write(
      source,
      SOURCE.replace('---\n', '---\nstatus: published\nupdated_at: 2026-12-12T00:00:00+08:00\n'),
    );
    assert.equal(isModified(source, deploy, 'note.md', vault), false);
  } finally {
    cleanup(root);
  }
});

test('isModified: 正文变了 → 已修改', () => {
  const { root, vault, deploy, source } = setup();
  try {
    write(source, SOURCE.replace('Hello world.', 'Hello changed.'));
    assert.equal(isModified(source, deploy, 'note.md', vault), true);
  } finally {
    cleanup(root);
  }
});

test('isModified: 只换图片字节、路径不变 → 已修改（替代 --force）', () => {
  const { root, vault, deploy, source, image } = setup();
  try {
    fs.copyFileSync(
      path.join(__dirname, 'fixtures', 'images', 'blue.png'),
      image,
    );
    assert.equal(isModified(source, deploy, 'note.md', vault), true);
  } finally {
    cleanup(root);
  }
});

test('isModified: 部署仓库没有这篇文章 → 已修改', () => {
  const { root, vault, deploy, source } = setup();
  try {
    fs.rmSync(path.join(deploy, 'posts', 'note.md'));
    assert.equal(isModified(source, deploy, 'note.md', vault), true);
  } finally {
    cleanup(root);
  }
});

test('isModified: 没有基线时退回旧逻辑（抹掉图片路径比较）', () => {
  const { root, vault, deploy, source } = setup({ withManifest: false });
  try {
    assert.equal(isModified(source, deploy, 'note.md', vault), false);
    write(source, SOURCE.replace('Hello world.', 'Hello changed.'));
    assert.equal(isModified(source, deploy, 'note.md', vault), true);
  } finally {
    cleanup(root);
  }
});

test('isModified: 引用图片解析不到 → 已修改（不能证明是最新）', () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const deploy = path.join(root, 'deploy');
    const broken = SOURCE.replace('![red](red.png)', '![red](missing.png)');
    const source = write(path.join(vault, 'note.md'), broken);
    write(path.join(deploy, 'posts', 'note.md'), DEPLOYED);
    write(
      path.join(deploy, 'posts', '.blog-manifest.json'),
      JSON.stringify({
        version: 1,
        articles: {
          'note.md': { v: 1, body: bodyHashOf(broken), meta: metaHashOf(broken), images: {} },
        },
      }),
    );
    assert.equal(isModified(source, deploy, 'note.md', vault), true);
  } finally {
    cleanup(root);
  }
});
