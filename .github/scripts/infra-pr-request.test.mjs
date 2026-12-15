import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import resolveRequest from './atlas-pr-request.cjs';

const base = 'a'.repeat(40);
const revision = 'b'.repeat(40);
const commentAt = '2026-11-21T13:00:00Z';
const savedAt = '2026-11-21T12:59:00Z';
const artifactName = `atlas-pr-3-${base}-${revision}`;
const savedPlan = {
  id: 101,
  name: artifactName,
  expired: false,
  created_at: savedAt,
  workflow_run: { id: 201, head_sha: base, repository_id: 7 },
};
const workflow = {
  id: 201,
  path: '.github/workflows/atlas-pr-comments.yml',
  event: 'issue_comment',
  run_attempt: 1,
  conclusion: 'success',
  head_sha: base,
  updated_at: savedAt,
};
const approved = {
  state: 'OPEN',
  isDraft: false,
  headRepository: { nameWithOwner: 'owner/taskly' },
  baseRefName: 'main',
  baseRefOid: base,
  headRefOid: revision,
  reviewDecision: 'APPROVED',
  mergeStateStatus: 'CLEAN',
};

async function resolve(body, options = {}) {
  const outputs = {};
  const calls = [];
  const context = {
    repo: { owner: 'owner', repo: 'taskly' },
    sha: base,
    payload: {
      comment: { body, created_at: commentAt, user: { id: 5, login: 'member', type: 'User' } },
      issue: { number: 3 },
      repository: { id: 7, default_branch: 'main' },
    },
  };
  const github = {
    rest: {
      repos: { getCollaboratorPermissionLevel: async () => ({
        data: { permission: options.permission ?? 'write', user: { id: options.userId ?? 5 } },
      }) },
      pulls: { get: async () => ({ data: {
        state: 'open',
        draft: false,
        head: { repo: { id: 7 }, sha: revision },
        base: { repo: { id: 7 }, ref: 'main', sha: base },
        ...options.pr,
      } }) },
      actions: { getWorkflowRun: async ({ run_id }) => {
        calls.push(run_id);
        return { data: { ...workflow, id: run_id, ...options.run } };
      } },
    },
    graphql: async (_query, { sha, number }) => {
      if (number !== undefined) {
        assert.equal(number, 3);
        calls.push('verify-policy');
        if (options.policyUnavailable) throw new Error('GitHub is unavailable');
        return { repository: {
          nameWithOwner: 'owner/taskly',
          defaultBranchRef: { name: 'main' },
          pullRequest: { ...approved, ...options.policy },
        } };
      }
      assert.equal(sha, revision);
      calls.push('verify-signature');
      return { repository: { object: { signature: {
        isValid: true,
        signer: { login: options.signer ?? 'member' },
      } } } };
    },
    request: async () => ({ data: { status: options.comparison ?? 'ahead' } }),
    paginate: async (endpoint, params) => {
      calls.push([endpoint, params.run_id]);
      assert.equal(params.name, artifactName);
      return options.artifacts ?? [savedPlan];
    },
  };
  await resolveRequest(github, context, { setOutput: (key, value) => { outputs[key] = value; } });
  return { outputs, calls };
}

test('plan pins the signed current commit, with an explicit fallback for other signers', async () => {
  const { outputs, calls } = await resolve('atlas plan');
  assert.equal(outputs.revision_sha, revision);
  assert.deepEqual(calls, ['verify-signature']);
  assert.match((await resolve('atlas plan', { signer: 'owner' })).outputs.message, /verified signature from the commenter/);
  const explicit = await resolve(`/atlas plan ${revision}`, { signer: 'someone-else' });
  assert.equal(explicit.outputs.command, 'plan');
  assert.deepEqual(explicit.calls, []);
  assert.match((await resolve(`atlas plan ${'c'.repeat(40)}`)).outputs.message, /current PR commit/);
});

test('closed, forked, divergent and malformed requests are rejected', async () => {
  assert.match((await resolve('atlas plan', { pr: { state: 'closed' } })).outputs.message, /open, ready/);
  assert.match((await resolve('atlas plan', { pr: { head: { repo: { id: 9 }, sha: revision } } })).outputs.message, /open, ready/);
  assert.match((await resolve('atlas plan', { comparison: 'diverged' })).outputs.message, /Update the PR branch/);
  assert.match((await resolve('atlas apply\n')).outputs.message, /Usage/);
  assert.match((await resolve('atlas apply --force')).outputs.message, /numeric plan run ID/);
});

test('apply selects the latest matching saved result that precedes the comment', async () => {
  const later = { ...savedPlan, id: 104, created_at: commentAt };
  const older = { ...savedPlan, id: 100, created_at: '2026-11-21T12:58:00Z' };
  const other = { ...savedPlan, id: 103, name: 'unrelated-pr-3' };
  const newest = { ...savedPlan, id: 102, workflow_run: { ...savedPlan.workflow_run, id: 202 } };
  const { outputs, calls } = await resolve('atlas apply', { artifacts: [older, later, other, newest, savedPlan] });
  assert.equal(outputs.artifact_id, '102');
  assert.equal(outputs.plan_run, '202');
  assert.deepEqual(calls, ['verify-policy', ['GET /repos/{owner}/{repo}/actions/artifacts', undefined], 202]);
});

test('explicit run selection and workflow provenance remain mandatory', async () => {
  const { outputs, calls } = await resolve('/atlas apply 201');
  assert.equal(outputs.artifact_id, '101');
  assert.deepEqual(calls, ['verify-policy', ['GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts', '201'], 201]);
  for (const run of [{ run_attempt: 2 }, { conclusion: 'failure' }, { path: '.github/workflows/other.yml' },
    { updated_at: commentAt }]) {
    assert.match((await resolve('atlas apply', { run })).outputs.message, /successful command run/);
  }
  assert.match((await resolve('atlas apply', { artifacts: [{ ...savedPlan, expired: true }] })).outputs.message, /No saved plan/);
});

test('Atlas runs only for verified repository writers', async () => {
  for (const options of [{ permission: 'none' }, { permission: 'read' }, { userId: 9 }]) {
    assert.deepEqual((await resolve('atlas plan', options)).outputs, {});
    assert.deepEqual((await resolve('atlas apply', options)).outputs, {});
  }
  assert.equal((await resolve('atlas plan', { permission: 'admin' })).outputs.command, 'plan');
});

test('apply requires GitHub approval and passing checks for the exact PR revision', async () => {
  for (const [policy, message] of [
    [{ reviewDecision: 'REVIEW_REQUIRED' }, /approved/],
    [{ reviewDecision: 'CHANGES_REQUESTED' }, /approved/],
    [{ reviewDecision: null }, /approved/],
    [{ mergeStateStatus: 'BLOCKED' }, /passing checks/],
    [{ mergeStateStatus: 'UNSTABLE' }, /passing checks/],
    [{ mergeStateStatus: 'UNKNOWN' }, /passing checks/],
    [{ mergeStateStatus: null }, /passing checks/],
    [{ state: 'CLOSED' }, /branch changed/],
    [{ isDraft: true }, /branch changed/],
    [{ headRepository: { nameWithOwner: 'fork/taskly' } }, /branch changed/],
    [{ baseRefName: 'dev' }, /branch changed/],
    [{ headRefOid: base }, /branch changed/],
    [{ baseRefOid: revision }, /branch changed/],
  ]) {
    const { outputs, calls } = await resolve('atlas apply', { policy });
    assert.match(outputs.message, message);
    assert.equal(outputs.command, undefined);
    assert.deepEqual(calls, ['verify-policy']);
  }
});

test('a GitHub policy API failure stops apply but does not block planning', async () => {
  const { outputs, calls } = await resolve('atlas apply 201', { policyUnavailable: true });
  assert.match(outputs.message, /Could not verify the GitHub PR policy/);
  assert.equal(outputs.command, undefined);
  assert.deepEqual(calls, ['verify-policy']);
  assert.equal((await resolve('atlas plan', { policyUnavailable: true })).outputs.command, 'plan');
});

test('the policy check before production SSH exits unsuccessfully when approval or GitHub becomes unavailable', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'taskly-atlas-policy-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'gh'), '#!/bin/sh\ncat >/dev/null\nprintf "%s\\n" "$MOCK_GITHUB_RESPONSE"\n', { mode: 0o755 });
  const script = fileURLToPath(new URL('atlas-apply-policy.cjs', import.meta.url));
  const data = { repository: {
    nameWithOwner: 'owner/taskly',
    defaultBranchRef: { name: 'main' },
    pullRequest: approved,
  } };
  function run(response) {
    return spawnSync(process.execPath, [script], { encoding: 'utf8', env: {
      ...process.env,
      PATH: [directory, process.env.PATH].join(delimiter),
      GITHUB_REPOSITORY: 'owner/taskly',
      PR_NUMBER: '3',
      HEAD_SHA: revision,
      BASE_SHA: base,
      MOCK_GITHUB_RESPONSE: JSON.stringify(response),
    } });
  }

  assert.equal(run({ data }).status, 0);
  const unavailable = run({ data, errors: [{ message: 'unavailable' }] });
  assert.equal(unavailable.status, 1);
  assert.match(unavailable.stderr, /Could not verify the GitHub PR policy/);
  const dismissed = run({ data: { repository: {
    ...data.repository, pullRequest: { ...approved, reviewDecision: 'REVIEW_REQUIRED' },
  } } });
  assert.equal(dismissed.status, 1);
  assert.match(dismissed.stderr, /must show the current PR as approved/);
});
