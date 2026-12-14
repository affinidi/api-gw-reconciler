import { readFileSync } from 'fs'
import { join } from 'path'

describe('auto-approve workflow', () => {
  const workflow = readFileSync(join(__dirname, '..', '.github', 'workflows', 'auto-approve.yml'), 'utf8')

  test('runs every action from a full commit id', () => {
    const actions = [...workflow.matchAll(/^\s*(?:- )?uses: (\S+)/gm)].map((match) => match[1])
    expect(actions.length).toBeGreaterThan(0)
    for (const action of actions) {
      expect(action).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
    }
  })

  test('approves labelled pull requests from the upgrade bot only', () => {
    const condition = /^\s+if: (.+)$/m.exec(workflow)?.[1] ?? ''
    const users = [...condition.matchAll(/github\.event\.pull_request\.user\.login == '([^']*)'/g)].map(
      (match) => match[1],
    )
    expect(condition).toContain("contains(github.event.pull_request.labels.*.name, 'auto-approve')")
    expect(users).toEqual(['github-actions[bot]'])
  })
})
