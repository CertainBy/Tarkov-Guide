import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { validateTaskWalkthroughs } from '../scripts/validate-task-walkthroughs.mjs'
import { getTaskWalkthrough, normalizeTaskWalkthroughs } from '../web/task-walkthroughs.js'

const idA = '657315e4a6af4ab4b50f3459'
const idB = '657315ddab5a49b71f098853'

test('normalizeTaskWalkthroughs cleans valid entries and drops invalid ones', () => {
  const idx = normalizeTaskWalkthroughs({
    format: 1,
    updatedAt: '2026-12-28',
    source: 'Fandom',
    walkthroughs: {
      [idA]: {
        equipment: ['  钥匙  ', '', 42],
        steps: [' 步骤一 ', '   '],
        warnings: [' 小心地雷 '],
        tip: '  先拿钥匙再进办公室。 ',
      },
      'not-a-hex-id': { steps: ['ignored'], tip: 'ignored' },
      [idB]: { equipment: [], steps: [], warnings: [], tip: '' },
    },
  })
  assert.equal(idx.format, 1)
  assert.equal(idx.updatedAt, '2026-12-28')
  assert.equal(idx.byTaskId.size, 1)
  assert.deepEqual(getTaskWalkthrough(idx, idA), {
    equipment: ['钥匙'],
    steps: ['步骤一'],
    warnings: ['小心地雷'],
    tip: '先拿钥匙再进办公室。',
  })
  assert.equal(getTaskWalkthrough(idx, 'not-a-hex-id'), null)
  assert.equal(getTaskWalkthrough(idx, idB), null)
  assert.equal(normalizeTaskWalkthroughs({ format: 2, walkthroughs: {} }).byTaskId.size, 0)
  assert.equal(normalizeTaskWalkthroughs(null).byTaskId.size, 0)
})

test('validateTaskWalkthroughs accepts bundled web/task-walkthroughs.json with zero errors', () => {
  const result = validateTaskWalkthroughs()
  assert.equal(result.ok, true, result.errors.slice(0, 10).join('\n'))
  assert.deepEqual(result.errors, [])
  assert.ok(result.count >= 430, `expected >= 430 walkthroughs, got ${result.count}`)
})

test('bundled task-walkthroughs steps have no literal numbered prefixes or unbalanced parentheses', () => {
  const webRoot = fileURLToPath(new URL('../web/', import.meta.url))
  const raw = JSON.parse(readFileSync(join(webRoot, 'task-walkthroughs.json'), 'utf8'))
  const idx = normalizeTaskWalkthroughs(raw)
  for (const [taskId, entry] of idx.byTaskId.entries()) {
    for (const [i, step] of entry.steps.entries()) {
      assert.equal(/^\s*\d+\s*[.)、]/.test(step), false, `${taskId}.steps[${i}] has redundant number prefix: ${step}`)
    }
    for (const [field, list] of [['equipment', entry.equipment], ['steps', entry.steps], ['warnings', entry.warnings]]) {
      for (const [i, text] of list.entries()) {
        const enDiff = (text.match(/\(/g) || []).length - (text.match(/\)/g) || []).length
        const cnDiff = (text.match(/（/g) || []).length - (text.match(/）/g) || []).length
        assert.equal(enDiff, 0, `${taskId}.${field}[${i}] has unbalanced ASCII parens: ${text}`)
        assert.equal(cnDiff, 0, `${taskId}.${field}[${i}] has unbalanced CJK parens: ${text}`)
      }
    }
  }
})
