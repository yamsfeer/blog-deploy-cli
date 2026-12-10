const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const { collectNoteLinks, planNoteLinks, slugHref } = require('../bin/links');
const { stageContent } = require('../bin/assetflow');
const { tmpDir, write, cleanup } = require('./helpers');

test('collectNoteLinks: 双链/别名/锚点/.md 链接；跳过图片、外链、页内锚点、代码', () => {
  const content = [
    '[[笔记A]]',
    '[[笔记B|别名]]',
    '[[笔记C#小节]]',
    '[[#本页]]',
    '[文字](笔记D.md)',
    '[文字2](笔记D.md#小节 "标题")',
    '[外链](https://example.com/y.md)',
    '[锚点](#section)',
    '![[图片.png]]',
    '`[[代码]]`',
    '```',
    '[[围栏代码]]',
    '```',
  ].join('\n');

  const refs = collectNoteLinks(content);
  assert.equal(refs.length, 6);
  assert.deepEqual(
    refs.map((r) => [r.kind, r.target, r.heading || null, r.label]),
    [
      ['wiki', '笔记A', null, '笔记A'],
      ['wiki', '笔记B', null, '别名'],
      ['wiki', '笔记C', '小节', '笔记C'],
      ['wiki', '', '本页', '本页'],
      ['md', '笔记D.md', null, '文字'],
      ['md', '笔记D.md', '小节', '文字2'],
    ],
  );
});

test('planNoteLinks: 已发布→.html，未发布→纯文本，找不到→broken，页内→纯文本', () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const post = write(path.join(vault, 'post.md'), '# post');
    for (const name of ['笔记A.md', '笔记B.md', '笔记C.md']) {
      write(path.join(vault, name), '# note');
    }

    const content = [
      '[[笔记A]]',
      '[[笔记A|别名A]]',
      '[[笔记B]]',
      '[文字](笔记C.md)',
      '[断链](不存在.md)',
      '[[#本页]]',
    ].join('\n');

    const plans = planNoteLinks({
      content,
      mdPath: post,
      vaultRoot: vault,
      publishedSlugs: new Set(['笔记A']),
    });

    assert.deepEqual(
      plans.map((p) => p.action),
      ['published', 'published', 'plain', 'plain', 'broken', 'sameNote'],
    );
    const href = `%E7%AC%94%E8%AE%B0A.html`;
    assert.equal(plans[0].replacement, `[笔记A](${href})`);
    assert.equal(plans[1].replacement, `[别名A](${href})`);
    assert.equal(plans[2].replacement, '笔记B');
    assert.equal(plans[3].replacement, '文字');
    assert.equal(plans[4].replacement, '[断链](不存在.md)');
    assert.equal(plans[5].replacement, '本页');
  } finally {
    cleanup(root);
  }
});

test('planNoteLinks: 非 .md 的本地链接不算跨笔记链接', () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const post = write(path.join(vault, 'post.md'), '# post');
    const plans = planNoteLinks({
      content: '[PDF](files/a.pdf)\n\n[页面](about.html)\n\n[[附件.png]]\n',
      mdPath: post,
      vaultRoot: vault,
      publishedSlugs: new Set(),
    });
    assert.deepEqual(plans, []);
  } finally {
    cleanup(root);
  }
});

test('slugHref: ASCII 括号也要转义，避免截断 Markdown 链接', () => {
  assert.equal(slugHref('A(B)'), 'A%28B%29');
  assert.match(slugHref('把博客发布链路搬到服务器'), /%E6%8A%8A/);
});

test('stageContent: 发布时改写跨笔记链接，断链进 issues', async () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const post = write(path.join(vault, 'post.md'), '# post');
    write(path.join(vault, 'target.md'), '# target');
    write(path.join(vault, 'other.md'), '# other');
    write(path.join(vault, 'A(B).md'), '# paren');

    const content = [
      '---',
      'title: t',
      '---',
      '',
      '[[target]]',
      '',
      '[[other]]',
      '',
      '[文字](target.md#小节)',
      '',
      '[[A(B)|括号]]',
      '',
      '[断](missing.md)',
    ].join('\n');

    const staged = await stageContent({
      content,
      mdPath: post,
      vaultRoot: vault,
      outDir: path.join(root, 'out'),
      urlPrefix: 'assets/post',
      publishedSlugs: new Set(['target', 'A(B)']),
    });

    assert.deepEqual(
      staged.issues.map((i) => i.code),
      ['E_NOTE_LINK_BROKEN'],
    );
    assert.match(staged.content, /\[target\]\(target\.html\)/);
    assert.match(staged.content, /^other$/m);
    assert.match(staged.content, /\[文字\]\(target\.html\)/);
    assert.match(staged.content, /\[括号\]\(A%28B%29\.html\)/);
    // 断链保持原样，等作者修
    assert.match(staged.content, /\[断\]\(missing\.md\)/);
  } finally {
    cleanup(root);
  }
});

test('stageContent: 没有 publishedSlugs 时不动跨笔记链接（图片管线单测用）', async () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    const post = write(path.join(vault, 'post.md'), '# post');
    const staged = await stageContent({
      content: '[[target]]\n',
      mdPath: post,
      vaultRoot: vault,
      outDir: path.join(root, 'out'),
      urlPrefix: 'assets/post',
    });
    assert.equal(staged.content, '[[target]]\n');
    assert.deepEqual(staged.issues, []);
  } finally {
    cleanup(root);
  }
});
