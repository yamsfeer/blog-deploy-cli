const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const { resolveConfig, requireDeployPath } = require('../bin/config');
const { CliError, EXIT } = require('../bin/errors');
const { tmpDir, write, cleanup } = require('./helpers');

function isCliError(code) {
  return (err) => {
    assert.ok(err instanceof CliError, `期望 CliError，实际 ${err && err.constructor.name}`);
    assert.equal(err.code, code);
    assert.equal(err.exitCode, EXIT.USAGE);
    return true;
  };
}

test('resolveConfig: 缺 --source 报 E_CONFIG_NO_SOURCE', () => {
  assert.throws(() => resolveConfig({}), isCliError('E_CONFIG_NO_SOURCE'));
});

test('resolveConfig: source 目录不存在报 E_CONFIG_SOURCE_MISSING', () => {
  const root = tmpDir();
  try {
    assert.throws(
      () => resolveConfig({ source: path.join(root, 'nope') }),
      isCliError('E_CONFIG_SOURCE_MISSING'),
    );
  } finally {
    cleanup(root);
  }
});

test('resolveConfig: 解析绝对路径、deploy、并去掉 siteUrl 末尾斜杠', () => {
  const root = tmpDir();
  try {
    const source = write(path.join(root, 'vault', 'a.md'), '# a');
    const deploy = path.join(root, 'deploy');
    fs.mkdirSync(deploy);
    const config = resolveConfig({
      source: path.dirname(source),
      deploy,
      siteUrl: 'https://example.com///',
    });
    assert.equal(config.sourceDir, path.dirname(source));
    assert.equal(config.deployPath, deploy);
    assert.equal(config.siteUrl, 'https://example.com');
  } finally {
    cleanup(root);
  }
});

test('resolveConfig: 相对路径按 cwd 解析', () => {
  const root = tmpDir();
  try {
    fs.mkdirSync(path.join(root, 'vault'));
    const rel = path.relative(process.cwd(), path.join(root, 'vault'));
    const config = resolveConfig({ source: rel });
    assert.equal(config.sourceDir, path.join(root, 'vault'));
    assert.equal(config.deployPath, null);
    assert.equal(config.siteUrl, null);
  } finally {
    cleanup(root);
  }
});

test('requireDeployPath: 缺 deploy 报 E_CONFIG_NO_DEPLOY', () => {
  assert.throws(() => requireDeployPath(null), isCliError('E_CONFIG_NO_DEPLOY'));
  assert.equal(requireDeployPath('/tmp/x'), '/tmp/x');
});
