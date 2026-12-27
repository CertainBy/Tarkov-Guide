import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const web = fileURLToPath(new URL('../web/', import.meta.url))
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const hex = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)
const WIKI_RESIDUE = /\[\[|\]\]|\{\{|\}\}|==|<gallery|<ref|\bFile:/i
const HAS_CJK = /[\u4e00-\u9fff]/

function checkString(value, label, errors, { maxLen = 0, allowLongEnglish = false } = {}) {
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(`${label} 必须为非空字符串`)
    return
  }
  const text = value.trim()
  if (maxLen && text.length > maxLen) {
    errors.push(`${label} 长度超出上限 ${maxLen}（当前 ${text.length}）`)
  }
  if (WIKI_RESIDUE.test(text)) {
    errors.push(`${label} 存在 Wikitext 残留：${text.slice(0, 80)}`)
  }
  if (!allowLongEnglish && text.length > 80 && !HAS_CJK.test(text)) {
    errors.push(`${label} 存在未翻译的长英文段落：${text.slice(0, 80)}`)
  }
}

export function validateTaskWalkthroughs({
  walkthroughsPath = join(web, 'task-walkthroughs.json'),
  tasksPath = join(web, 'tasks.json'),
} = {}) {
  const errors = []
  let data, tasksList
  try {
    data = JSON.parse(readFileSync(walkthroughsPath, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    return { ok: false, errors: [`无法读取或解析 ${walkthroughsPath}（${e.message}）`], count: 0 }
  }
  try {
    tasksList = JSON.parse(readFileSync(tasksPath, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    return { ok: false, errors: [`无法读取或解析 ${tasksPath}（${e.message}）`], count: 0 }
  }
  if (!Array.isArray(tasksList)) {
    return { ok: false, errors: [`${tasksPath} 必须为任务数组`], count: 0 }
  }
  const taskIds = new Set(tasksList.filter((t) => record(t) && typeof t.id === 'string').map((t) => t.id))

  if (!record(data)) return { ok: false, errors: ['task-walkthroughs.json 根节点必须是对象'], count: 0 }
  if (data.format !== 1) errors.push('format 必须为 1')
  if (typeof data.updatedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.updatedAt)) {
    errors.push('updatedAt 必须为 YYYY-MM-DD 日期字符串')
  }
  if (!record(data.walkthroughs)) {
    errors.push('walkthroughs 必须为以 taskId 为键的对象')
    return { ok: false, errors, count: 0 }
  }

  let count = 0
  for (const [taskId, entry] of Object.entries(data.walkthroughs)) {
    count++
    const prefix = `walkthroughs.${taskId}`
    if (!hex(taskId) || !taskIds.has(taskId)) {
      errors.push(`${prefix} · taskId 无效或不存在于 tasks.json`)
    }
    if (!record(entry)) {
      errors.push(`${prefix} · 条目必须是对象`)
      continue
    }
    for (const field of ['equipment', 'steps', 'warnings']) {
      if (!Array.isArray(entry[field])) {
        errors.push(`${prefix}.${field} 必须为字符串数组`)
      } else {
        entry[field].forEach((s, i) => checkString(s, `${prefix}.${field}[${i}]`, errors))
      }
    }
    if (Array.isArray(entry.steps) && entry.steps.length === 0) {
      errors.push(`${prefix}.steps 至少包含 1 条步骤`)
    }
    checkString(entry.tip, `${prefix}.tip`, errors, { maxLen: 140 })
  }

  return { ok: errors.length === 0, errors, count }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      walkthroughs: { type: 'string' },
      tasks: { type: 'string' },
    },
  })
  const result = validateTaskWalkthroughs({
    walkthroughsPath: values.walkthroughs,
    tasksPath: values.tasks,
  })
  if (!result.ok) {
    for (const error of result.errors.slice(0, 50)) console.error(error)
    if (result.errors.length > 50) console.error(`... 共 ${result.errors.length} 条错误`)
    process.exitCode = 1
  } else {
    console.log(`任务文字攻略校验通过，共 ${result.count} 个任务`)
  }
}
