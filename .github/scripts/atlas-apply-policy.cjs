const query = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      nameWithOwner
      defaultBranchRef { name }
      pullRequest(number: $number) {
        state
        isDraft
        headRepository { nameWithOwner }
        baseRefName
        baseRefOid
        headRefOid
        reviewDecision
        mergeStateStatus
      }
    }
  }
`;

async function atlasApplyBlocker(graphql, { owner, repo, number, head, base }) {
  let repository;
  try {
    ({ repository } = await graphql(query, { owner, repo, number }));
  } catch {
    return 'Could not verify the GitHub PR policy. Post a new command when GitHub is available.';
  }
  const pr = repository?.pullRequest;
  if (pr?.state !== 'OPEN' || pr.isDraft !== false ||
      pr.headRepository?.nameWithOwner !== repository.nameWithOwner ||
      pr.baseRefName !== repository.defaultBranchRef?.name ||
      pr.headRefOid !== head || pr.baseRefOid !== base) {
    return 'The PR or default branch changed. Update the PR and request a new plan.';
  }
  if (pr.reviewDecision !== 'APPROVED') {
    return 'GitHub must show the current PR as approved before Atlas can apply. Post a new command after approval.';
  }
  if (pr.mergeStateStatus !== 'CLEAN') {
    return 'GitHub must show the current PR as mergeable with passing checks before Atlas can apply. Resolve the merge blockers and post a new command.';
  }
}

module.exports = atlasApplyBlocker;

if (require.main === module) {
  const { execFileSync } = require('node:child_process');
  const { GITHUB_REPOSITORY, PR_NUMBER, HEAD_SHA, BASE_SHA } = process.env;
  const [owner, repo] = GITHUB_REPOSITORY.split('/');

  async function graphql(query, { owner, repo, number }) {
    const response = execFileSync('gh', ['api', 'graphql', '--input', '-'], {
      input: JSON.stringify({ query, variables: { owner, repo, number } }),
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const { data, errors } = JSON.parse(response);
    if (errors?.length || !data) throw new Error('Missing GitHub policy result.');
    return data;
  }

  atlasApplyBlocker(graphql, { owner, repo, number: Number(PR_NUMBER), head: HEAD_SHA, base: BASE_SHA })
    .then((blocker) => {
      if (!blocker) return;
      console.error(`::error::${blocker}`);
      process.exitCode = 1;
    });
}
