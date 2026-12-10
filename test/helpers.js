const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures');
const BIN = path.join(ROOT, 'bin', 'index.js');

function tmpDir(prefix = 'blog-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function fixture(...parts) {
  return path.join(FIXTURES, ...parts);
}

function copyFixture(rel, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(fixture(rel), dest);
  return dest;
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function git(cwd, ...args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败：${res.stderr || res.stdout}`);
  }
  return (res.stdout || '').trim();
}

function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Blog Test');
  return dir;
}

function commitAll(dir, message) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-m', message);
}

function runBlog(args, opts = {}) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: opts.cwd || ROOT,
    encoding: 'utf-8',
    env: { ...process.env, ...(opts.env || {}) },
  });
}

function hasFfmpeg() {
  return spawnSync('ffmpeg', ['-version'], { encoding: 'utf-8' }).status === 0;
}

module.exports = {
  ROOT,
  FIXTURES,
  BIN,
  tmpDir,
  write,
  fixture,
  copyFixture,
  cleanup,
  git,
  initRepo,
  commitAll,
  runBlog,
  hasFfmpeg,
};
