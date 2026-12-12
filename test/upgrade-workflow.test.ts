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
