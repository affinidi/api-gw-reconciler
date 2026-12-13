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

  test('runs the age check before anything is installed', () => {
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
