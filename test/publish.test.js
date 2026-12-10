const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { sha256 } = require('../bin/manifest');
const {
  tmpDir,
  write,
  copyFixture,
  cleanup,
  git,
  initRepo,
  commitAll,
  runBlog,
} = require('./helpers');

const NOTE = [
  '---',
  'title: Note',
  'date: 2026-12-11',
  'status: draft',
  '---',
  '',
  'Hello world.',
  '',
  '![red](img/red.png)',
  '',
  '下一篇：[[other]]',
  '',
].join('\n');

function publish(vault, deploy) {
  const res = runBlog([
    'publish',
    '--source',
    vault,
    '--deploy',
    deploy,
    'note.md',
    '--json',
    '--no-vault-commit',
  ]);
  return { res, json: res.stdout ? JSON.parse(res.stdout) : null };
}

test('publish 集成：发布、无改动跳过、只换图片也会重发、--force 已移除', async () => {
  const root = tmpDir();
  try {
    // 部署仓库 + 本地 bare origin（完全离线）
    const origin = path.join(root, 'origin.git');
    const initBare = spawnSync('git', ['init', '--bare', origin], { encoding: 'utf-8' });
    assert.equal(initBare.status, 0, initBare.stderr);

    const deploy = path.join(root, 'deploy');
    initRepo(deploy);
    write(
      path.join(deploy, 'posts', 'other.md'),
      '---\ntitle: Other\ndate: 2026-12-10\nstatus: published\n---\n\nOther body\n',
    );
    commitAll(deploy, 'init deploy');
    git(deploy, 'remote', 'add', 'origin', origin);
    git(deploy, 'push', '-u', 'origin', 'main');

    // vault
    const vault = path.join(root, 'vault');
    initRepo(vault);
    const note = write(path.join(vault, 'note.md'), NOTE);
    write(
      path.join(vault, 'other.md'),
      '---\ntitle: Other\ndate: 2026-12-10\nstatus: published\n---\n\nOther body\n',
    );
    const red = copyFixture('images/red.png', path.join(vault, 'img', 'red.png'));
    const redHash = sha256(fs.readFileSync(red));
    commitAll(vault, 'init vault');

    // 1. 首次发布：图片改写 + 跨笔记链接改写 + 写基线
    const first = publish(vault, deploy);
    assert.equal(first.res.status, 0, first.res.stderr);
    assert.equal(first.json.ok, true);
    assert.equal(first.json.articles.length, 1);
    assert.equal(first.json.deploy.pushed, true);

    const deployed = fs.readFileSync(path.join(deploy, 'posts', 'note.md'), 'utf-8');
    assert.match(deployed, /!\[red\]\(assets\/note\/red\.webp\)/);
    assert.match(deployed, /\[other\]\(other\.html\)/);

    const manifestPath = path.join(deploy, 'posts', '.blog-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    assert.equal(manifest.version, 1);
    assert.equal(manifest.articles['note.md'].images['img/red.png'], redHash);

    // 2. 没有任何改动：跳过，不产生部署提交
    const second = publish(vault, deploy);
    assert.equal(second.res.status, 0, second.res.stderr);
    assert.equal(second.json.noop, true);
    assert.equal(second.json.articles.length, 0);

    // 3. 只换图片字节，正文不变：必须自动判定为已修改（不再需要 --force）
    fs.copyFileSync(path.join(__dirname, 'fixtures', 'images', 'blue.png'), red);
    const third = publish(vault, deploy);
    assert.equal(third.res.status, 0, third.res.stderr);
    assert.equal(third.json.ok, true);
    assert.equal(third.json.articles.length, 1);
    const manifest3 = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    assert.notEqual(manifest3.articles['note.md'].images['img/red.png'], redHash);

    // 4. 换完图之后再次发布：又应该是 noop
    const fourth = publish(vault, deploy);
    assert.equal(fourth.res.status, 0, fourth.res.stderr);
    assert.equal(fourth.json.noop, true);

    // 5. --force 已经移除
    const forced = runBlog([
      'publish',
      '--source',
      vault,
      '--deploy',
      deploy,
      'note.md',
      '--force',
      '--json',
      '--no-vault-commit',
    ]);
    assert.notEqual(forced.status, 0);
    assert.match(forced.stderr, /unknown option/i);

    // 源文件最终仍是发布状态；正文没被链接改写污染
    const source = fs.readFileSync(note, 'utf-8');
    assert.match(source, /status: published/);
    assert.match(source, /\[\[other\]\]/);
    assert.match(source, /!\[red\]\(img\/red\.png\)/);
  } finally {
    cleanup(root);
  }
});
