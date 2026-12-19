const schemaPath = 'apps/server/schema.sql';
const marker = '<!-- taskly-atlas-pr-reminder -->';

function reminderBody(files, fromFork, docs) {
  const changes = (path) => files.some(file => file.filename === path || file.previous_filename === path);
  const schemaChanged = changes(schemaPath);
  const configChanged = changes('atlas.hcl');
  const schemaRemoved = files.some(file =>
    (file.filename === schemaPath && file.status === 'removed') ||
    (file.previous_filename === schemaPath && file.filename !== schemaPath));
  const guide = `[Atlas の操作手順](${docs}/atlas-pr-comments.md)`;
  const maintenance = `[スキーマ保守手順](${docs}/no-ddl-code-release.md#schema-maintenance)`;

  if (configChanged || schemaRemoved) {
    return [marker, '### DB スキーマ保守が必要です', '',
      'Atlas の設定またはスキーマ定義ファイルの削除・移動が含まれています。',
      `マージ前に ${maintenance} に沿って変更内容をレビューし、必要な適用を行ってください。`,
    ].join('\n');
  }
  if (!schemaChanged) {
    if (files.length < 3000) return null;
    return [marker, '### DB スキーマ変更の確認が必要です', '',
      '変更ファイル数が GitHub API の取得上限に達しました。',
      `\`${schemaPath}\` に変更がある場合は、マージ前に ${guide} に沿って plan と apply を行ってください。`,
    ].join('\n');
  }

  const steps = fromFork
    ? ['フォークからの PR なので、メンテナーが同じリポジトリ内のブランチに変更を取り込み、plan と apply を行ってからマージしてください。']
    : [
      '1. 最新の `main` を取り込んで PR を Ready for review にし、書き込み権限を持つメンバーが `atlas plan` とコメントします。',
      '2. 計画の SQL をレビューし、GitHub の承認と必須チェックが揃ったら `atlas apply` とコメントします。',
      '3. apply が成功したことを確認してから PR をマージします。',
    ];
  return [marker, '### Atlas の適用が必要です', '',
    `\`${schemaPath}\` が変更されています。マージ前に本番 DB への適用を完了してください。`, '',
    ...steps, '', `詳細は ${guide} を参照してください。`,
  ].join('\n');
}

module.exports = async function remind(github, context, core) {
  const { owner, repo } = context.repo;
  const { workflow_run: run, repository } = context.payload;
  if (run.event !== 'pull_request' || !run.head_repository || !run.head_branch) return;

  // Resolve the PR with GitHub's API; workflow_run.pull_requests can be empty for forks.
  const prs = await github.paginate(github.rest.pulls.list, {
    owner, repo, state: 'open', base: repository.default_branch,
    head: `${run.head_repository.owner.login}:${run.head_branch}`, per_page: 100,
  });
  const pr = prs.find(pr => pr.head.repo?.id === run.head_repository.id &&
    pr.head.ref === run.head_branch && pr.head.sha === run.head_sha &&
    pr.base.repo.id === repository.id && pr.base.ref === repository.default_branch);
  if (!pr) {
    core.info('No current matching PR; skipping the Atlas reminder.');
    return;
  }

  const files = await github.paginate(github.rest.pulls.listFiles, {
    owner, repo, pull_number: pr.number, per_page: 100,
  });
  const docs = `${context.serverUrl}/${owner}/${repo}/blob/${repository.default_branch}/docs/operations`;
  const body = reminderBody(files, pr.head.repo.id !== repository.id, docs);
  const comments = await github.paginate(github.rest.issues.listComments, {
    owner, repo, issue_number: pr.number, per_page: 100,
  });
  const previous = comments.find(comment => comment.user?.login === 'github-actions[bot]' &&
    comment.body?.startsWith(marker));

  // The PR may have changed while fetching its files and comments.
  const { data: current } = await github.rest.pulls.get({ owner, repo, pull_number: pr.number });
  if (current.state !== 'open' || current.head.sha !== pr.head.sha ||
      current.base.sha !== pr.base.sha || current.base.ref !== pr.base.ref) {
    core.info('PR changed; skipping the outdated Atlas reminder.');
    return;
  }
  if (previous) {
    if (!body) {
      await github.rest.issues.deleteComment({ owner, repo, comment_id: previous.id });
    } else if (previous.body !== body) {
      await github.rest.issues.updateComment({ owner, repo, comment_id: previous.id, body });
    }
  } else if (body) {
    await github.rest.issues.createComment({ owner, repo, issue_number: pr.number, body });
  }
};
