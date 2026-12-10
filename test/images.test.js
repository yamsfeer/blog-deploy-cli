const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { collectRefs, safeStem, resolveTarget, buildNameIndex } = require('../bin/images');
const { stageContent, encodeUrlPath } = require('../bin/assetflow');
const { tmpDir, write, copyFixture, cleanup, hasFfmpeg } = require('./helpers');

test('collectRefs: 找出 md/双链/HTML 属性引用，跳过外链和代码', () => {
  const content = [
    '![red](red.png)',
    '![[anim.gif|320]]',
    '<img src="icon.svg" width="20">',
    '<video src="clip.mp4" poster="cover.webp"></video>',
    '![remote](https://example.com/a.png)',
    '`![inline](code.png)`',
    '```',
    '![fenced](fenced.png)',
    '```',
  ].join('\n');

  const refs = collectRefs(content);
  assert.deepEqual(
    refs.map((r) => r.target),
    ['red.png', 'anim.gif', 'icon.svg', 'clip.mp4', 'cover.webp'],
  );
  assert.deepEqual(
    refs.map((r) => r.kind),
    ['md', 'wiki', 'attr', 'attr', 'attr'],
  );
  assert.equal(refs[1].width, 320);
  assert.equal(refs[3].attr, 'src');
  assert.equal(refs[4].attr, 'poster');
});

test('safeStem: ASCII 安全化，中文名退化为内容哈希', () => {
  const root = tmpDir();
  try {
    const chinese = write(path.join(root, '中文 图片.png'), 'fixture-bytes');
    assert.equal(safeStem('/tmp/My Photo.png'), 'My-Photo');
    assert.equal(safeStem('/tmp/a--b.webp'), 'a-b');
    assert.match(safeStem(chinese), /^img-[0-9a-f]{8}$/);
  } finally {
    cleanup(root);
  }
});

test('safeStem: 中文名用文件内容哈希，不同内容不撞名', () => {
  const root = tmpDir();
  try {
    const one = safeStem(write(path.join(root, '图片.png'), 'one'));
    const two = safeStem(write(path.join(root, '另一张.png'), 'two'));
    assert.match(one, /^img-[0-9a-f]{8}$/);
    assert.match(two, /^img-[0-9a-f]{8}$/);
    assert.notEqual(one, two);
  } finally {
    cleanup(root);
  }
});

test('resolveTarget: 相对路径、vault 根、唯一文件名都能解析；同名不猜', () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const note = write(path.join(vault, 'note.md'), '# note');
    const pic = copyFixture('images/a/pic.png', path.join(vault, 'a', 'pic.png'));
    copyFixture('images/b/pic.png', path.join(vault, 'b', 'pic.png'));
    const only = copyFixture('images/red.png', path.join(vault, 'a', 'only.png'));
    const index = buildNameIndex(vault);

    assert.equal(resolveTarget('a/pic.png', note, vault), pic);
    assert.equal(resolveTarget('only.png', note, vault, index), only);
    // 两处都有 pic.png：有歧义，不猜
    assert.equal(resolveTarget('pic.png', note, vault, index), null);
    assert.equal(resolveTarget('../outside.png', note, vault), null);
  } finally {
    cleanup(root);
  }
});

test('encodeUrlPath: 逐段编码，保留斜杠', () => {
  assert.equal(
    encodeUrlPath('中文 图/a b.png'),
    '%E4%B8%AD%E6%96%87%20%E5%9B%BE/a%20b.png',
  );
});

test('stageContent: PNG→WebP、SVG 原样、双链宽度改写成 img width', async () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const note = write(path.join(vault, 'note.md'), '# note');
    copyFixture('images/red.png', path.join(vault, 'red.png'));
    write(path.join(vault, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');

    const content = [
      '---',
      'title: t',
      '---',
      '',
      '![red](red.png)',
      '',
      '![[icon.svg]]',
      '',
      '![[red.png|400]]',
    ].join('\n');
    const outDir = path.join(root, 'out');

    const staged = await stageContent({
      content,
      mdPath: note,
      vaultRoot: vault,
      outDir,
      urlPrefix: 'assets/post',
    });

    assert.equal(staged.issues.length, 0);
    assert.deepEqual(
      staged.assets.map((a) => a.name),
      ['red.webp', 'icon.svg'],
    );
    assert.match(staged.content, /!\[red\]\(assets\/post\/red\.webp\)/);
    assert.match(staged.content, /!\[icon\]\(assets\/post\/icon\.svg\)/);
    assert.match(staged.content, /<img src="assets\/post\/red\.webp" width="400" alt="red">/);
    assert.ok(fs.existsSync(path.join(outDir, 'red.webp')));
    assert.ok(fs.existsSync(path.join(outDir, 'icon.svg')));
  } finally {
    cleanup(root);
  }
});

test('stageContent: 不同目录的同名图片输出名不冲突', async () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const note = write(path.join(vault, 'note.md'), '# note');
    copyFixture('images/a/pic.png', path.join(vault, 'a', 'pic.png'));
    copyFixture('images/b/pic.png', path.join(vault, 'b', 'pic.png'));

    const staged = await stageContent({
      content: '![a](a/pic.png)\n\n![b](b/pic.png)\n',
      mdPath: note,
      vaultRoot: vault,
      outDir: path.join(root, 'out'),
      urlPrefix: 'assets/post',
    });

    assert.equal(staged.issues.length, 0);
    assert.equal(staged.assets.length, 2);
    const names = staged.assets.map((a) => a.name);
    assert.equal(new Set(names).size, 2);
    for (const name of names) {
      assert.match(staged.content, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.ok(fs.existsSync(path.join(root, 'out', name)));
    }
  } finally {
    cleanup(root);
  }
});

test('stageContent: 中文图片名转成 img-<hash>.webp', async () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const note = write(path.join(vault, 'note.md'), '# note');
    copyFixture('images/中文 图片.png', path.join(vault, '中文 图片.png'));

    const staged = await stageContent({
      content: '![中](中文%20图片.png)\n',
      mdPath: note,
      vaultRoot: vault,
      outDir: path.join(root, 'out'),
      urlPrefix: 'assets/post',
    });

    assert.equal(staged.issues.length, 0);
    assert.equal(staged.assets.length, 1);
    assert.match(staged.assets[0].name, /^img-[0-9a-f]{8}\.webp$/);
    assert.match(staged.content, /assets\/post\/img-[0-9a-f]{8}\.webp/);
  } finally {
    cleanup(root);
  }
});

test('stageContent: GIF→MP4 + 封面，正文用 video 标签', { skip: !hasFfmpeg() }, async () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const note = write(path.join(vault, 'note.md'), '# note');
    copyFixture('images/anim.gif', path.join(vault, 'anim.gif'));

    const staged = await stageContent({
      content: '![[anim.gif|320]]\n',
      mdPath: note,
      vaultRoot: vault,
      outDir: path.join(root, 'out'),
      urlPrefix: 'assets/post',
    });

    assert.equal(staged.issues.length, 0);
    assert.equal(staged.assets.length, 1);
    assert.equal(staged.assets[0].kind, 'video');
    assert.equal(staged.assets[0].name, 'anim.mp4');
    assert.equal(staged.assets[0].posterName, 'anim-poster.webp');
    assert.match(staged.content, /^<video controls muted playsinline preload="metadata" poster="assets\/post\/anim-poster\.webp" width="320"><source src="assets\/post\/anim\.mp4"/);
    assert.ok(fs.existsSync(path.join(root, 'out', 'anim.mp4')));
    assert.ok(fs.existsSync(path.join(root, 'out', 'anim-poster.webp')));
  } finally {
    cleanup(root);
  }
});
