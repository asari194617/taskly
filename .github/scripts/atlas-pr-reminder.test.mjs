import assert from 'node:assert/strict';
import test from 'node:test';
import remind from './atlas-pr-reminder.cjs';

const marker = '<!-- taskly-atlas-pr-reminder -->';
const schema = { filename: 'apps/server/schema.sql', status: 'modified' };
const botComment = (body) => ({ id: 5, user: { login: 'github-actions[bot]' }, body });

async function runReminder(options = {}) {
  const headRepo = { id: options.fork ? 8 : 7, owner: { login: options.fork ? 'contributor' : 'owner' } };
  const pr = {
    number: 10, state: 'open', draft: true,
    head: { repo: headRepo, ref: 'change', sha: 'a'.repeat(40) },
    base: { repo: { id: 7 }, ref: 'main', sha: 'b'.repeat(40) },
  };
  const run = {
    event: 'pull_request', head_repository: headRepo, head_branch: pr.head.ref,
    head_sha: pr.head.sha, pull_requests: [], ...options.run,
  };
  const context = {
    repo: { owner: 'owner', repo: 'taskly' }, serverUrl: 'https://github.com',
    payload: { repository: { id: 7, default_branch: 'main' }, workflow_run: run },
  };
  const writes = [];
  const list = () => {};
  const listFiles = () => {};
  const listComments = () => {};
  const github = {
    rest: {
      pulls: { list, listFiles, get: async () => ({ data: options.current ?? pr }) },
      issues: {
        listComments,
        createComment: async params => writes.push(['create', params]),
        updateComment: async params => writes.push(['update', params]),
        deleteComment: async params => writes.push(['delete', params]),
      },
    },
    paginate: async (method, params) => {
      assert.equal(params.per_page, 100);
      if (method === list) {
        assert.equal(params.head, `${headRepo.owner.login}:change`);
        assert.equal(params.base, 'main');
        assert.equal(params.state, 'open');
        return options.prs ?? [pr];
      }
      if (method === listFiles) {
        assert.equal(params.pull_number, 10);
        return options.files ?? [schema];
      }
      assert.equal(method, listComments);
      assert.equal(params.issue_number, 10);
      return options.comments ?? [];
    },
  };
  await remind(github, context, { info: () => {} });
  return writes;
}

test('a schema-changing PR receives manual Atlas instructions even while in draft', async () => {
  const [[operation, params]] = await runReminder();
  assert.equal(operation, 'create');
  assert.equal(params.issue_number, 10);
  assert.ok(params.body.startsWith(marker));
  assert.match(params.body, /`apps\/server\/schema.sql`/);
  assert.match(params.body, /`atlas plan`/);
  assert.match(params.body, /`atlas apply`/);
  assert.match(params.body, /apply が成功したことを確認してから PR をマージ/);
  assert.match(params.body, /docs\/operations\/atlas-pr-comments\.md/);
});

test('code-only PRs receive no reminder and removing a schema change clears the previous reminder', async () => {
  const files = [{ filename: 'apps/web/schema.sql' }];
  assert.deepEqual(await runReminder({ files }), []);
  assert.deepEqual(await runReminder({ files, comments: [botComment(marker)] }), [
    ['delete', { owner: 'owner', repo: 'taskly', comment_id: 5 }],
  ]);
});

test('the same reminder is reused and user comments cannot impersonate it', async () => {
  const [[, { body }]] = await runReminder();
  assert.deepEqual(await runReminder({ comments: [botComment(body)] }), []);
  const [[operation, params]] = await runReminder({ comments: [botComment(`${marker}\nold`)] });
  assert.equal(operation, 'update');
  assert.equal(params.comment_id, 5);
  assert.equal(params.body, body);
  const user = { id: 9, user: { login: 'contributor' }, body: marker };
  assert.equal((await runReminder({ comments: [user] }))[0][0], 'create');
});

test('forks receive maintainer guidance even with an empty workflow PR list', async () => {
  const [[operation, { body }]] = await runReminder({ fork: true });
  assert.equal(operation, 'create');
  assert.match(body, /メンテナーが同じリポジトリ内のブランチ/);
  assert.doesNotMatch(body, /`atlas apply`/);
});

test('configuration changes or removal and renaming of the schema require maintenance', async () => {
  for (const file of [
    { filename: 'atlas.hcl' },
    { ...schema, status: 'removed' },
    { filename: 'schema.old.sql', previous_filename: schema.filename, status: 'renamed' },
  ]) {
    const [[, { body }]] = await runReminder({ files: [file] });
    assert.match(body, /スキーマ保守手順/);
    assert.doesNotMatch(body, /`atlas apply`/);
  }
});

test('a truncated file list prompts a manual schema check', async () => {
  const files = Array.from({ length: 3000 }, (_, i) => ({ filename: `file-${i}` }));
  const [[, { body }]] = await runReminder({ files });
  assert.match(body, /取得上限/);
  assert.match(body, /plan と apply/);
});

test('unrelated events, stale runs, and PRs that change during the lookup do not write comments', async () => {
  assert.deepEqual(await runReminder({ run: { event: 'push' } }), []);
  assert.deepEqual(await runReminder({ run: { head_sha: 'c'.repeat(40) } }), []);
  assert.deepEqual(await runReminder({ prs: [] }), []);
  assert.deepEqual(await runReminder({ current: { state: 'closed' } }), []);
});
