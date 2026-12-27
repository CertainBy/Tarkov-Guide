import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchDesktopGuide } from './guide-fixture.mjs'

const webRoot = fileURLToPath(new URL('../web/', import.meta.url))
const tasks = JSON.parse(readFileSync(join(webRoot, 'tasks.json'), 'utf8'))
const walkthroughData = JSON.parse(readFileSync(join(webRoot, 'task-walkthroughs.json'), 'utf8'))
const walkthroughs = walkthroughData.walkthroughs || {}

// Pick a task with >4 steps and a map point on ground-zero (fallback to any >4 step task)
const longTask =
  tasks.find((t) => walkthroughs[t.id]?.steps?.length > 4 && t.id === '657315e4a6af4ab4b50f3459') ||
  tasks.find((t) => walkthroughs[t.id]?.steps?.length > 4 && t.goals?.some((g) => g.points?.length))
assert.ok(longTask, 'expected a task with >4 walkthrough steps and map points')

// Pick a task without walkthrough
const noWalkTask = tasks.find((t) => !walkthroughs[t.id])
assert.ok(noWalkTask, 'expected a task without walkthrough')

const click = (page, selector) => page.locator(selector).first().click()
async function openTask(page, taskObj) {
  await click(page, '[data-act="tasks"]')
  await page.fill('#query', taskObj.name)
  await page.locator('#taskrows .row').filter({ hasText: taskObj.name }).first().click()
  await page.locator('#dialog[open]').waitFor()
  await page.locator(`#dialog [data-act="pin:${taskObj.id}"]`).waitFor()
}

const g = await launchDesktopGuide({ width: 1280, height: 850 })
const p = g.page
p.setDefaultTimeout(12000)
try {
  // Wait for walkthroughs JSON to finish loading
  await p.waitForFunction(async () => {
    const res = await fetch('task-walkthroughs.json')
    return res.ok
  })

  // 1. Open long task -> walkthrough section appears before goals and collapses >4 steps
  await openTask(p, longTask)
  const section = p.locator('#dialog .task-walkthrough')
  await section.waitFor({ state: 'visible' })
  const orderOk = await p.evaluate(() => {
    const wt = document.querySelector('#dialog .task-walkthrough')
    const goal = document.querySelector('#dialog .goal')
    return Boolean(wt && goal && (wt.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING))
  })
  assert.equal(orderOk, true, 'walkthrough should render before task goals')

  const totalSteps = walkthroughs[longTask.id].steps.length
  assert.equal(await section.locator('.walkthrough-steps li').count(), 3, 'long walkthrough should collapse to 3 steps')
  await section.locator('.walkthrough-toggle').click()
  assert.equal(await section.locator('.walkthrough-steps li').count(), totalSteps, 'clicking toggle should expand all steps')
  await section.locator('.walkthrough-toggle').click()
  assert.equal(await section.locator('.walkthrough-steps li').count(), 3, 'clicking toggle again should collapse back')

  // Pin task so it shows on map, then close dialog
  await click(p, `#dialog [data-act="pin:${longTask.id}"]`)
  await click(p, '#dialog [data-act="close"]')

  // 2. Open task without walkthrough -> no .task-walkthrough section
  await openTask(p, noWalkTask)
  assert.equal(await p.locator('#dialog .task-walkthrough').count(), 0, 'task without Fandom Guide should not render walkthrough section')
  await click(p, '#dialog [data-act="close"]')

  // 3. Switch to task's map and click marker -> bubble displays walkthrough tip
  const pt = longTask.goals.flatMap((goal) => goal.points || [])[0]
  await click(p, '[data-act="maps"]')
  await click(p, `[data-act="map:${pt[0]}"]`)
  await p.waitForFunction(() => document.querySelector('#base img')?.naturalWidth > 0)
  await p.locator(`#markers button[title="${longTask.name}"]`).first().click()
  const tipEl = p.locator('#bubble .bubble-walkthrough-tip')
  await tipEl.waitFor({ state: 'visible' })
  const tipText = (await tipEl.innerText()).trim()
  assert.ok(tipText.length > 0, 'bubble walkthrough tip should be non-empty')
  assert.deepEqual(g.pageErrors, [])
  console.log('Task walkthrough modal, collapse toggle, empty guard, and map bubble E2E passed')
} finally {
  await g.close()
}
