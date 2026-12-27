import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isAllowedRemoteGuideUrl, resolveTaskGuideRequest } from '../src/protocol-assets.mjs'
import { taskGuideFieldErrors } from '../src/task-catalog.mjs'
import { DEFAULT_ANCHOR_RADIUS, DEFAULT_HEIGHT_TOLERANCE } from '../web/task-guides.js'

const web = fileURLToPath(new URL('../web/', import.meta.url))
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const hex = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)
const nonempty = (v) => typeof v === 'string' && v.trim().length > 0
const imagePath = (src) => {
  if (typeof src !== 'string') return false
  const request = resolveTaskGuideRequest('app://guide/task-guides/' + src)
  return request?.kind === 'image' && request.relativePath === src
}

// Inspect the RIFF container and frame headers without decoding pixels.
function isWebP(bytes) {
  const tag = (offset) => bytes.toString('latin1', offset, offset + 4)
  if (bytes.length < 20 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || bytes.readUInt32LE(4) !== bytes.length - 8) return false
  let frame = false
  let animated = false
  let pos = 12
  while (pos + 8 <= bytes.length) {
    const type = tag(pos)
    const size = bytes.readUInt32LE(pos + 4)
    const start = pos + 8
    if (start + size > bytes.length) return false
    if (type === 'VP8 ') {
      if (size <= 10 || bytes.readUIntLE(start + 3, 3) !== 0x2a019d ||
          !(bytes.readUInt16LE(start + 6) & 0x3fff) || !(bytes.readUInt16LE(start + 8) & 0x3fff)) return false
      frame = true
    } else if (type === 'VP8L') {
      if (size <= 5 || bytes[start] !== 0x2f || bytes[start + 4] >> 5) return false
      frame = true
    } else if (type === 'VP8X') {
      if (pos !== 12 || size !== 10 || bytes.readUInt32LE(start) & 0xffffffc1) return false
      animated = Boolean(bytes[start] & 2)
    } else if (animated && type === 'ANMF' && size > 24) {
      frame = true
    }
    pos = start + size + (size & 1)
  }
  return frame && pos === bytes.length
}

function checkLocation(entry, task, maps, report) {
  let goal
  if ('goalId' in entry) {
    if (hex(entry.goalId) && Array.isArray(task?.goals)) goal = task.goals.find((g) => g?.id === entry.goalId)
    if (!goal) report('goalId 无效或不属于该任务')
  }
  if ('map' in entry && !maps.has(entry.map)) report('map 地图不存在')
  for (const key of ['radius', 'heightTolerance']) {
    if (key in entry && (!Number.isFinite(entry[key]) || entry[key] < 0)) report(key + ' 必须是非负有限数')
  }
  if (!('anchor' in entry)) return
  if (!entry.map) report('anchor 必须指定 map')
  const { anchor, radius = DEFAULT_ANCHOR_RADIUS, heightTolerance = DEFAULT_HEIGHT_TOLERANCE } = entry
  if (!Array.isArray(anchor) || ![2, 3].includes(anchor.length) || !anchor.every(Number.isFinite)) {
    report('anchor 必须包含 2 或 3 个有限数字 [x,z,y?]')
    return
  }
  if (!Array.isArray(goal?.points)) return
  const points = goal.points.filter((p) => Array.isArray(p) && p[0] === entry.map)
  const [x, z, y] = anchor
  if (points.length && !points.some(([, px, pz, py]) =>
    Math.hypot(px - x, pz - z) <= radius && (y === undefined || Math.abs(py - y) <= heightTolerance))) {
    report('anchor 锚点偏离目标点位，超出 radius 或 heightTolerance 容差')
  }
}

export function validateTaskGuides({
  dir = join(web, 'task-guides'), tasksPath = join(web, 'tasks.json'), itemsPath = join(web, 'items.json'),
  mapsPath = join(web, 'maps.json'), maxImageBytes = 512 * 1024, maxTotalBytes = 100 * 1024 * 1024,
  allowOrphans = false,
} = {}) {
  const errors = []
  const referenced = new Set()
  let remoteImages = 0
  const ids = new Set()
  let totalBytes = 0
  function load(path, valid, expectation, fallback) {
    try {
      const data = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
      if (valid(data)) return data
      errors.push(path + ' 格式无效，应为' + expectation)
    } catch (e) {
      errors.push((e.code === 'ENOENT' ? '缺少文件 ' : '无法读取或解析 JSON ') + path + '（' + e.message + '）')
    }
    return fallback
  }
  const items = load(itemsPath, record, '物品词典', {})
  const maps = new Set(Object.keys(load(mapsPath, record, '地图词典', {})))
  const tasks = new Map()
  for (const task of load(tasksPath, Array.isArray, '任务数组', [])) {
    if (!record(task) || typeof task.id !== 'string') {
      errors.push('tasks.json 中存在无效任务')
      continue
    }
    tasks.set(task.id, task)
    for (const message of taskGuideFieldErrors(task, items, maps)) errors.push('任务 ' + task.id + ' · ' + message)
  }
  const index = load(join(dir, 'index.json'), record, '索引对象', null)
  if (index && index.format !== 1) errors.push('index.json 的 format 必须为 1')
  if (index && !Array.isArray(index.entries)) errors.push('index.json 的 entries 必须为数组')

  function checkImage(image, report) {
    if (typeof image?.caption !== 'string') report('caption 必须为字符串')
    for (const key of ['width', 'height']) {
      if (record(image) && key in image && !(Number.isSafeInteger(image[key]) && image[key] > 0)) {
        report(key + ' 必须为正整数')
      }
    }
    if (!record(image)) return report('image must be an object')
    const hasSrc = Object.hasOwn(image, 'src')
    const hasUrl = Object.hasOwn(image, 'url')
    if (!hasSrc && !hasUrl) return report('image requires src or url')
    if (hasSrc && (typeof image.src !== 'string' || !imagePath(image.src))) report('src is not allowlisted ' + JSON.stringify(image.src))
    if (hasUrl) {
      if (typeof image.url !== 'string' || !isAllowedRemoteGuideUrl(image.url)) report('url is not an allowed guide image URL')
      else remoteImages++
    }
    if (!hasSrc || typeof image.src !== 'string' || !imagePath(image.src) || referenced.has(image.src)) return
    const src = image.src
    referenced.add(src)
    const path = join(dir, src)
    try {
      if (src.includes('/') && !lstatSync(join(dir, src.split('/')[0])).isDirectory()) {
        return report(src + ' 的上级目录无效或是符号链接')
      }
      const file = lstatSync(path)
      if (!file.isFile()) return report(src + ' 不是普通文件')
      totalBytes += file.size
      if (file.size > maxImageBytes) report(src + ' 单图大小超出上限 ' + maxImageBytes + ' 字节')
      else if (!isWebP(readFileSync(path))) report(src + ' WebP 魔数或数据块无效')
    } catch (e) {
      report(src + ' 文件缺失或无法读取（' + e.message + '）')
    }
  }

  const entries = Array.isArray(index?.entries) ? index.entries : []
  entries.forEach((entry, i) => {
    const label = 'entries[' + i + '] ' + (typeof entry?.id === 'string' ? entry.id : '')
    const report = (message) => errors.push(label + ' · ' + message)
    if (!record(entry)) return report('条目必须是对象')
    if (typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(entry.id)) report('id 格式无效')
    else if (ids.has(entry.id)) report('id 重复')
    else ids.add(entry.id)
    const task = tasks.get(entry.taskId)
    if (!hex(entry.taskId) || !task) report('taskId 无效或任务不存在')
    checkLocation(entry, task, maps, report)
    for (const key of ['title', 'summary']) if (!nonempty(entry[key])) report(key + ' 必须为非空字符串')
    if (!Array.isArray(entry.images) || !entry.images.length) return report('images 必须为非空数组')
    entry.images.forEach((image, j) => checkImage(image, (message) => report('images[' + j + '] ' + message)))
  })
  if (totalBytes > maxTotalBytes) errors.push('图片总大小 ' + totalBytes + ' 字节超出上限 ' + maxTotalBytes + ' 字节')

  function scan(folder, prefix = '') {
    try {
      for (const file of readdirSync(folder, { withFileTypes: true })) {
        const src = prefix + file.name
        if (file.isDirectory()) scan(join(folder, file.name), src + '/')
        else if (!file.isFile() || (src !== 'index.json' && !imagePath(src))) errors.push('非白名单文件 ' + src)
        else if (src !== 'index.json' && !referenced.has(src)) errors.push('孤儿文件 ' + src)
      }
    } catch (e) {
      errors.push('无法扫描目录 ' + folder + '（' + e.message + '）')
    }
  }
  if (!allowOrphans && index) scan(dir)
  return { ok: !errors.length, errors, entries: entries.length, images: referenced.size + remoteImages, totalBytes }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    dir: { type: 'string' }, tasks: { type: 'string' }, items: { type: 'string' }, maps: { type: 'string' },
    'allow-orphans': { type: 'boolean' },
  } })
  const result = validateTaskGuides({
    dir: values.dir, tasksPath: values.tasks, itemsPath: values.items, mapsPath: values.maps,
    allowOrphans: values['allow-orphans'],
  })
  if (!result.ok) {
    for (const error of result.errors) console.error(error)
    process.exitCode = 1
  } else {
    console.log('任务攻略校验通过，条目 ' + result.entries + '，图片 ' + result.images + '，共 ' + result.totalBytes + ' 字节')
  }
}
