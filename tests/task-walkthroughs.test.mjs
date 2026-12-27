import assert from 'node:assert/strict'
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
