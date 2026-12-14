import { javascript, awscdk, Component, JsonFile, JsonPatch, TaskStep, TestFailureBehavior } from 'projen'
import { Job, JobCallingReusableWorkflow, JobPermission } from 'projen/lib/github/workflows-model'
import { NpmAccess } from 'projen/lib/javascript'
import { TrailingComma } from 'projen/lib/javascript/prettier'

const MIN_NODE_VERSION = '20.0.0'
// https://www.npmjs.com/package/projen
export const PROJEN_VERSION = '0.82.4'
// https://www.npmjs.com/package/aws-cdk-lib
const MIN_AWS_CDK_LIB_VERSION = '2.144.0'
// https://www.npmjs.com/package/constructs
const MIN_CONSTRUCTS_VERSION = '10.3.0'
// https://github.com/aws/jsii-compiler
const JSII_VERSION = '~5.4.0'
// https://www.npmjs.com/package/openapi-merge
// keep this pinned to not have accidental side-effects
const OPENAPI_MERGE_VERSION = '1.3.2'

// const NODE_BUILD_VERSION = '18.16.0-alpine3.18'

const project = new awscdk.AwsCdkConstructLibrary({
  defaultReleaseBranch: 'main',
  author: 'Marat Shakirov',
  authorAddress: 'marat.s@affinidi.com',
  repositoryUrl: 'https://github.com/affinidi/api-gw-reconciler.git',
  name: 'api-gw-reconciler',
  packageName: '@affinidi/api-gw-reconciler',
  minNodeVersion: MIN_NODE_VERSION,
  projenVersion: PROJEN_VERSION,
  projenrcTs: true,
  packageManager: javascript.NodePackageManager.NPM,
  cdkVersion: MIN_AWS_CDK_LIB_VERSION,
  constructsVersion: MIN_CONSTRUCTS_VERSION,
  jsiiVersion: JSII_VERSION,
  github: true,
  buildWorkflow: false,
  release: false,
  autoMerge: false,
  package: true,
  licensed: true,
  license: 'Apache-2.0',
  prettier: true,
  npmAccess: NpmAccess.PUBLIC,

  githubOptions: {
    mergify: false,
    workflows: true,
  },

  autoApproveUpgrades: true,

  // Auto-approve is for the bot's dependency upgrade PRs only. A person's PR always gets a human review, so no
  // personal account is on this list.
  autoApproveOptions: {
    allowedUsernames: ['github-actions[bot]'],
    label: 'auto-approve',
    secret: 'GITHUB_TOKEN',
  },

  prettierOptions: {
    settings: {
      printWidth: 120,
      semi: false,
      singleQuote: true,
      trailingComma: TrailingComma.ALL,
    },
  },
  eslintOptions: {
    dirs: [],
    ignorePatterns: ['!.projenrc.js', '*.spec.ts', '*.test.ts'],
  },
  gitignore: ['cdk.out', 'test/integ.reconciler.ts.snapshot', 'examples/cdk.out'],
  //non jsii deps must be bundled
  bundledDeps: [
    '@aws-lambda-powertools/logger',
    '@aws-sdk/client-s3',
    '@aws-sdk/client-api-gateway',
    'atlassian-openapi',
    `openapi-merge@${OPENAPI_MERGE_VERSION}`,
  ],
  devDeps: [
    '@aws-lambda-powertools/commons',
    'esbuild',
    '@types/aws-lambda',
    '@semantic-release/git',
    '@semantic-release/npm',
    '@semantic-release/exec',
    'semantic-release',
    'cdk-nag',
    `@aws-cdk/integ-runner@^${MIN_AWS_CDK_LIB_VERSION}-alpha.0`,
    `@aws-cdk/integ-tests-alpha@^${MIN_AWS_CDK_LIB_VERSION}-alpha.0`,
    'ts-node',
    'source-map-support',
  ],
  scripts: {
    'semantic-release': 'semantic-release',
    lint: 'npm run eslint',
  },
})

project.eslint?.addRules({
  'no-magic-numbers': [
    'error',
    {
      ignore: [0],
      enforceConst: true,
    },
  ],
})

project.packageTask.reset()
project.packageTask.exec('npx projen package-all')
project.addPackageIgnore('.github')
project.addPackageIgnore('.npm/')
project.addPackageIgnore('.cdk.out/')
project.addPackageIgnore('.coverage/')

const pr: Job = {
  name: 'test',
  runsOn: ['ubuntu-latest'],
  steps: [
    { uses: 'actions/checkout@v4' },
    { uses: 'actions/setup-node@v4', with: { 'node-version': MIN_NODE_VERSION } },
    { run: 'npm ci' },
    { run: 'npm run lint' },
    { run: 'npm run test' },
    { run: 'npm run build' },
  ],
  permissions: {
    contents: JobPermission.READ,
    checks: JobPermission.READ,
    statuses: JobPermission.READ,
    securityEvents: JobPermission.WRITE,
  },
}

const pr_workflow = project.github!.addWorkflow('pr')

pr_workflow.on({
  workflowDispatch: {},
  pullRequest: {}, //switch to pullRequestTarget after merge
  // pullRequestTarget: {},
})

pr_workflow.addJobs({ pr })

const release: Job = {
  environment: {
    name: 'publishEnv',
  },
  runsOn: ['ubuntu-latest'],
  steps: [
    {
      name: 'Checkout',
      uses: 'actions/checkout@v4',
      with: { 'persist-credentials': false },
    },
    {
      name: 'Setup Node.js',
      uses: 'actions/setup-node@v4',
      with: {
        'node-version': 20,
        'registry-url': 'https://registry.npmjs.org',
        scope: '@affinidi',
      },
    },
    {
      name: 'Install dependencies',
      run: 'npm ci',
    },
    {
      name: 'build',
      run: 'npm run build',
    },
    {
      name: 'release',
      run: 'npm run semantic-release',
      env: {
        NODE_AUTH_TOKEN: '${{ secrets.PUBLIC_NPM_NODE_AUTH_TOKEN }}',
        GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}',
      },
    },
  ],
  permissions: {
    contents: JobPermission.WRITE,
    checks: JobPermission.READ,
    statuses: JobPermission.READ,
    securityEvents: JobPermission.WRITE,
    packages: JobPermission.WRITE,
  },
}

const release_workflow = project.github!.addWorkflow('release')

release_workflow.on({
  workflowDispatch: {},
  push: {
    branches: ['main'],
  },
})

release_workflow.addJobs({ release })

new JsonFile(project, '.releaserc.json', {
  obj: {
    branches: ['main'],
    plugins: [
      '@semantic-release/commit-analyzer',
      '@semantic-release/release-notes-generator',
      // comment due to conflict with got (via npm-check-updates)
      // '@semantic-release/gitlab',
      '@semantic-release/npm',
      [
        '@semantic-release/git',
        {
          // see: https://github.com/semantic-release/git/issues/280
          assets: [],
          message: 'chore(release): ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}',
        },
      ],
      [
        '@semantic-release/exec',
        {
          successCmd: 'echo RELEASE_TAG=v${nextRelease.version} > build.env',
        },
      ],
    ],
  },
})

// A reusable workflow from another repository must name a ref, so it is pinned to
// a full commit id. It only reads the checkout and uses no secrets.
const security: JobCallingReusableWorkflow = {
  uses: 'affinidi/pipeline-security/.github/workflows/security-scanners.yml@562c63eebc9a465ef61c605d7eb6cc857d8a51b7',
  with: { 'config-path': '.github/labeler.yml' },
  permissions: {
    contents: JobPermission.READ,
  },
}

const security_workflow = project.github!.addWorkflow('security')

security_workflow.on({
  pullRequest: {},
  workflowDispatch: {},
})

security_workflow.addJobs({ security })

project.github?.addDependabot()

// The auto-approve job holds a token that can approve pull requests, so its action runs from a fixed commit, not a
// tag that can be moved. To update it: resolve the new tag to its commit and change both the id and the version.
project.github!.actions.set(
  'hmarr/auto-approve-action',
  'hmarr/auto-approve-action@24ec4c8cc344fe1cdde70ff37e55ace9e848a1d8', // v2.2.1
)

// Age-gate the auto-approved dependency upgrade PR. projen's `upgrade`
// workflow opens a PR labelled `auto-approve`, so a dependency version published
// minutes ago would be approved with no human looking at it. Add a step to the
// upgrade job that flags any direct dependency bumped to a version younger than
// 48h (compromised npm releases are usually pulled within a day or two), and
// apply the `auto-approve` label only when none are present. Otherwise the PR
// gets no label, so auto-approve.yml does not fire and a person has to look (the
// age-gate step logs which dependencies were held). Applying no label, rather
// than a `needs-review` one, avoids failing PR creation on a label that may not
// exist. Patched onto the generated workflow so it survives `npx projen`.
//
// The check must decide before any project dependency is installed. Otherwise an
// install script from a new version could change the check's result or the patch.
// So the job does not run `npm ci` and `npx projen upgrade`. It runs the upgrade
// task's steps itself: first the version resolver, which only edits package.json,
// then the check, and only then the install and the rest of the task. Lifecycle
// scripts stay off for every npm command in the job. The resolver itself
// (npm-check-updates, fetched by npx) still runs before the check.
const upgradeWorkflow = project.github?.tryFindWorkflow('upgrade')
const upgradeTask = project.tasks.tryFind('upgrade')
if (!upgradeWorkflow?.file || !upgradeTask) {
  throw new Error('could not find the generated `upgrade` workflow and task to patch')
}
const upgradeFile = upgradeWorkflow.file

// projen fills in the `upgrade` task's steps (its dependency lists) only at synthesis, so they are copied into the
// workflow here, once every dependency is known.
class AgeGateBeforeInstall extends Component {
  public preSynthesize(): void {
    const spec = upgradeTask!._renderSpec()
    // The step list and the `npm update` command are lazy values; resolve them as projen does for tasks.json.
    const lazy = (_key: string, value: unknown): unknown => (typeof value === 'function' ? value() : value)
    const [resolveStep, ...installSteps]: TaskStep[] = JSON.parse(JSON.stringify(spec.steps ?? [], lazy))
    if (!resolveStep?.exec?.startsWith('npx npm-check-updates') || installSteps.length === 0) {
      throw new Error('the `upgrade` task no longer starts with the version resolver: review the age-gate order')
    }
    // Only plain steps are copied; a step with a condition, cwd, env or args fails the synth instead.
    const installCommands = installSteps.map((step) => {
      const { exec, spawn, ...rest } = step
      if (Object.keys(rest).length === 0 && exec && !spawn) return exec
      if (Object.keys(rest).length === 0 && spawn && !exec) return `npx projen ${spawn}`
      throw new Error(`unexpected step in the \`upgrade\` task: ${JSON.stringify(step)}`)
    })
    const env = { ...spec.env, npm_config_ignore_scripts: 'true' }
    upgradeFile.patch(
      // Steps 2 and 3 are the generated install and upgrade. Fail the synth if that changes.
      JsonPatch.test('/jobs/upgrade/steps/2/run', 'npm ci', TestFailureBehavior.FAIL_SYNTHESIS),
      JsonPatch.test('/jobs/upgrade/steps/3/run', 'npx projen upgrade', TestFailureBehavior.FAIL_SYNTHESIS),
      JsonPatch.replace('/jobs/upgrade/steps/2', { name: 'Resolve dependency upgrades', env, run: resolveStep.exec }),
      // BASE_REF is HEAD because the job checks out the branch and upgrades the working tree.
      JsonPatch.replace('/jobs/upgrade/steps/3', {
        name: 'Age-gate brand-new dependencies',
        id: 'age_gate',
        env: { BASE_REF: 'HEAD' },
        run: 'node scripts/check-upgrade-age.mjs',
      }),
      JsonPatch.add('/jobs/upgrade/steps/4', {
        name: 'Install the upgraded dependencies',
        env,
        run: installCommands.join('\n'),
      }),
    )
  }
}
new AgeGateBeforeInstall(project)

upgradeFile.patch(
  // Expose the gate result as a job output the `pr` job reads.
  JsonPatch.add('/jobs/upgrade/outputs/has_new_deps', '${{ steps.age_gate.outputs.has_new_deps }}'),
  // Label auto-approve only when the age check ran and found no new dependency.
  // Expression && and || return an operand and '' counts as false, so the label
  // must be the middle operand: `x && '' || 'auto-approve'` always gives auto-approve.
  JsonPatch.replace(
    '/jobs/pr/steps/4/with/labels',
    "${{ needs.upgrade.outputs.has_new_deps == 'false' && 'auto-approve' || '' }}",
  ),
)

// The label input only adds labels. An upgrade PR that is already open keeps `auto-approve` from an earlier clean
// run, and the update below would then be approved. So when this run's check did not report 'false', take the label
// off the open upgrade PR before updating it. A failed lookup or removal fails the job, so the PR is not updated.
upgradeFile.patch(
  JsonPatch.test('/jobs/pr/steps/4/name', 'Create Pull Request', TestFailureBehavior.FAIL_SYNTHESIS),
  JsonPatch.add('/jobs/pr/steps/4', {
    name: 'Withdraw auto-approve from the open upgrade PR',
    if: "needs.upgrade.outputs.has_new_deps != 'false'",
    env: { GH_TOKEN: '${{ secrets.PROJEN_GITHUB_TOKEN }}' },
    run: [
      'set -euo pipefail',
      'numbers=$(gh pr list --repo "$GITHUB_REPOSITORY" --head github-actions/upgrade --state open --json number --jq \'.[].number\')',
      'for number in $numbers; do',
      '  labels=$(gh pr view "$number" --repo "$GITHUB_REPOSITORY" --json labels --jq \'.labels[].name\')',
      '  if grep -qx auto-approve <<< "$labels"; then',
      '    gh pr edit "$number" --repo "$GITHUB_REPOSITORY" --remove-label auto-approve',
      '  fi',
      'done',
    ].join('\n'),
  }),
)

// Every job states its own permissions. The workflow default is read-only on the
// contents, so nothing falls back to the repository's default token access.
for (const workflow of project.github?.workflows ?? []) {
  workflow.file?.addOverride('permissions', { contents: 'read' })
}

project.synth()
