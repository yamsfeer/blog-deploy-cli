const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { scanSourceDir } = require('../bin/scanner');
const { checkPublish } = require('../bin/preflight');
const { tmpDir, write, cleanup, initRepo, commitAll } = require('./helpers');

test('checkPublish: 已发布链接→警告改写，未发布链接→警告转纯文本，断链→阻塞', () => {
  const root = tmpDir();
  try {
    const vault = path.join(root, 'vault');
    write(
      path.join(vault, 'note.md'),
      [
        '---',
        'title: Note',
        'date: 2026-12-11',
        'status: draft',
        '---',
        '',
        '[[published]]',
        '',
        '[[other]]',
        '',
        '[[missing]]',
      ].join('\n'),
    );
    write(
      path.join(vault, 'published.md'),
      '---\ntitle: Published\ndate: 2026-12-10\nstatus: published\n---\n\nbody\n',
    );
    write(
      path.join(vault, 'other.md'),
      '---\ntitle: Other\ndate: 2026-12-10\n---\n\nbody\n',
    );

    const deploy = path.join(root, 'deploy');
    initRepo(deploy);
    write(
      path.join(deploy, 'posts', 'published.md'),
      '---\ntitle: Published\ndate: 2026-12-10\nstatus: published\n---\n\nbody\n',
    );
    commitAll(deploy, 'init');

    const entries = scanSourceDir(vault).filter((e) => e.relativePath === 'note.md');
    const { errors, warnings } = checkPublish(vault, deploy, entries);

    assert.deepEqual(
      errors.map((e) => e.code),
      ['E_NOTE_LINK_BROKEN'],
    );
    const codes = warnings.map((w) => w.code);
    assert.ok(codes.includes('W_NOTE_LINK'));
    assert.ok(codes.includes('W_NOTE_LINK_PLAIN'));
  } finally {
    cleanup(root);
  }
});
