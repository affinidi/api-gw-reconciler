import { execFileSync } from 'child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const script = join(__dirname, '..', 'scripts', 'check-upgrade-age.mjs')

describe('dependency age check', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'age-check-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'left-pad': '^1.3.0' } }))
  })

  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('holds auto-approve when it cannot read the base package.json', () => {
    const output = join(dir, 'github-output')
    writeFileSync(output, '')
    execFileSync('node', [script], {
      cwd: dir,
      env: { ...process.env, BASE_REF: 'no-such-ref', GITHUB_OUTPUT: output },
      stdio: 'pipe',
    })
    expect(readFileSync(output, 'utf8')).toBe('has_new_deps=true\n')
  })
})
