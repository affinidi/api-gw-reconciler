import { readFileSync } from 'fs'
import { join } from 'path'

// GitHub expressions return one operand of && and ||, as JavaScript does, and '' counts as false.
// This reads the one shape the upgrade workflow uses: `has_new_deps <op> '<value>' && '<a>' || '<b>'`.
const labelFor = (expression: string, hasNewDeps: string): string => {
  const match =
    /^\$\{\{ needs\.upgrade\.outputs\.has_new_deps (==|!=) '([^']*)' && '([^']*)' \|\| '([^']*)' \}\}$/.exec(expression)
  if (!match) {
    throw new Error(`unexpected label expression: ${expression}`)
  }
  const [, operator, value, whenTrue, otherwise] = match
  const condition = operator === '==' ? hasNewDeps === value : hasNewDeps !== value
  return (condition && whenTrue) || otherwise
}

describe('upgrade workflow labels', () => {
  const workflow = readFileSync(join(__dirname, '..', '.github', 'workflows', 'upgrade.yml'), 'utf8')
  const expression = /^\s+labels: (.+)$/m.exec(workflow)?.[1] ?? ''

  test('withholds auto-approve when the age check finds a new dependency', () => {
    expect(labelFor(expression, 'true')).toBe('')
  })

  test('applies auto-approve when the age check finds none', () => {
    expect(labelFor(expression, 'false')).toBe('auto-approve')
  })

  test('withholds auto-approve when the age check left no result', () => {
    expect(labelFor(expression, '')).toBe('')
  })
})

// The upgrade job's steps in order, each as its YAML text (the job's six-space `- ` items).
const upgradeJobSteps = (workflow: string): string[] => {
  const job = /\n {2}upgrade:\n([\s\S]*?)\n {2}pr:\n/.exec(workflow)?.[1]
  if (!job) {
    throw new Error('upgrade job not found')
  }
  return job.split(/\n {6}- /).slice(1)
}

describe('upgrade workflow order', () => {
  const workflow = readFileSync(join(__dirname, '..', '.github', 'workflows', 'upgrade.yml'), 'utf8')
  const steps = upgradeJobSteps(workflow)
  const installs = (step: string): boolean => /\bnpm (ci|i|install|update|exec|run)\b|\bnpx projen\b/.test(step)

  test('runs the age check before any project dependency is installed', () => {
    const gate = steps.findIndex((step) => /^\s*id: age_gate$/m.test(step))
    const firstInstall = steps.findIndex(installs)
    expect(gate).toBeGreaterThan(-1)
    expect(firstInstall).toBeGreaterThan(gate)
  })

  test('runs the upgrade task steps, with the version resolver split off before the check', () => {
    const tasks = JSON.parse(readFileSync(join(__dirname, '..', '.projen', 'tasks.json'), 'utf8'))
    const taskCommands: string[] = tasks.tasks.upgrade.steps.map(
      (step: { exec?: string; spawn?: string }) => step.exec ?? `npx projen ${step.spawn}`,
    )
    const resolve = steps.find((step) => step.startsWith('name: Resolve dependency upgrades')) ?? ''
    const install = steps.find((step) => step.startsWith('name: Install the upgraded dependencies')) ?? ''
    const block = /\n {8}run: \|-\n((?: {10}.*\n?)+)/.exec(install)?.[1] ?? ''
    expect(/^\s*run: (.+)$/m.exec(resolve)?.[1]).toBe(taskCommands[0])
    expect(
      block
        .split('\n')
        .filter(Boolean)
        .map((line) => line.trim()),
    ).toEqual(taskCommands.slice(1))
  })

  test('runs every npm command with lifecycle scripts off', () => {
    const npmSteps = steps.filter((step) => /\bnp[mx] /.test(step))
    expect(npmSteps.length).toBeGreaterThan(0)
    for (const step of npmSteps) {
      expect(step).toMatch(/^\s*npm_config_ignore_scripts: "true"$/m)
    }
  })
})

// The pr job's steps in order, each as its YAML text.
const prJobSteps = (workflow: string): string[] => {
  const job = /\n {2}pr:\n([\s\S]*?)\npermissions:/.exec(workflow)?.[1]
  if (!job) {
    throw new Error('pr job not found')
  }
  return job.split(/\n {6}- /).slice(1)
}

// Reads the one shape the withdraw step uses: `needs.upgrade.outputs.has_new_deps != '<value>'`.
const runsFor = (step: string, hasNewDeps: string): boolean => {
  const match = /^\s*if: needs\.upgrade\.outputs\.has_new_deps != '([^']*)'$/m.exec(step)
  if (!match) {
    throw new Error(`unexpected condition in: ${step}`)
  }
  return hasNewDeps !== match[1]
}

describe('upgrade workflow on an upgrade PR that is already open', () => {
  const workflow = readFileSync(join(__dirname, '..', '.github', 'workflows', 'upgrade.yml'), 'utf8')
  const steps = prJobSteps(workflow)
  const withdraw = steps.findIndex((step) => /--remove-label auto-approve/.test(step))
  const createPr = steps.findIndex((step) => step.startsWith('name: Create Pull Request'))

  test('takes auto-approve off the open upgrade PR before updating it', () => {
    expect(withdraw).toBeGreaterThan(-1)
    expect(createPr).toBeGreaterThan(withdraw)
    expect(steps[withdraw]).toMatch(/--head github-actions\/upgrade --state open/)
    expect(steps[withdraw]).toMatch(/set -euo pipefail/)
  })

  test('withdraws it unless the age check reported no new dependency', () => {
    expect(runsFor(steps[withdraw] ?? '', 'true')).toBe(true)
    expect(runsFor(steps[withdraw] ?? '', '')).toBe(true)
    expect(runsFor(steps[withdraw] ?? '', 'false')).toBe(false)
  })
})
