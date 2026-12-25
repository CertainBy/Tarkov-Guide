import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import previews from '../web/previews.json' with { type: 'json' }
import { createItemIconCache, isValidWebp, DEFAULT_NEGATIVE_TTL_MS } from '../src/item-icon-cache.mjs'

const ids = Object.keys(previews).slice(0, 12)
const id = ids[0]
const image = Buffer.from(previews[id], 'base64')
const cdn = 'https://assets.tarkov.dev/' + id
function fixture(t, options = {}) {
  const iconsDir = mkdtempSync(join(tmpdir(), 'tarkov-icons-'))
  t.after(() => rmSync(iconsDir, { recursive: true, force: true }))
  const calls = []
  const cache = createItemIconCache({
    iconsDir, isAllowedId: new Set(ids), ...options,
    async request(url, init) {
      calls.push(url)
      assert.equal(init.redirect, 'error')
      assert.ok(init.signal instanceof AbortSignal)
      return options.request ? options.request(url) : new Response(image)
    },
  })
  return { ...cache, calls, iconsDir, file: join(iconsDir, id + '.webp') }
}

test('物品图标仅允许目录中 24 位小写字母数字 ID，非法路径与未知 ID 不读文件、不联网', async (t) => {
  const invalid = [null, 123, '../' + id, '..\\' + id, '%2f' + id, id + '.webp', id.toUpperCase(),
    id.slice(1), id + 'x', id.slice(1) + '-', id + '\0']
  const s = fixture(t, { isAllowedId: new Set(invalid) })
  const unknown = 'z'.repeat(24)
  writeFileSync(join(s.iconsDir, unknown + '.webp'), image)
  for (const key of [...invalid, unknown]) {
    assert.deepEqual(await s.resolve(key), { ok: false, reason: 'not-allowed' })
  }
  assert.deepEqual(s.calls, [])
})

test('命中磁盘不联网，截断和超限的文件重新获取并原子替换', async (t) => {
  const s = fixture(t, { maxBytes: image.length })
  writeFileSync(s.file, image)
  assert.deepEqual(await s.resolve(id), { ok: true, bytes: image, source: 'disk' })
  assert.equal(s.calls.length, 0)
  for (const invalid of [image.subarray(0, -1), Buffer.alloc(image.length + 1)]) {
    writeFileSync(s.file, invalid)
    const result = await Promise.all(Array.from({ length: 10 }, () => s.resolve(id)))
    assert.ok(result.every((item) => item.source === 'cdn'))
    assert.deepEqual(readFileSync(s.file), image)
    assert.deepEqual(readdirSync(s.iconsDir), [id + '.webp'])
  }
  assert.deepEqual(s.calls, [cdn + '-icon.webp', cdn + '-icon.webp'])
})

test('仅主图返回 404 才试网格图，缓存成功的回退图', async (t) => {
  const s = fixture(t, {
    request: (url) => url.endsWith('-icon.webp') ? new Response(null, { status: 404 }) : new Response(image),
  })
  assert.equal((await s.resolve(id)).source, 'cdn')
  assert.equal((await s.resolve(id)).source, 'disk')
  assert.deepEqual(s.calls, [cdn + '-icon.webp', cdn + '-grid-image.webp'])
  assert.deepEqual(readFileSync(s.file), image)
})

test('PNG、HTML、截断或超限的 WEBP 不写入磁盘，也不缓存失败', async (t) => {
  assert.ok(isValidWebp(image))
  const responses = [
    new Response(Buffer.from('89504e470d0a1a0a', 'hex')),
    new Response('<html>bad gateway</html>'),
    new Response(image.subarray(0, 12)),
    new Response(image.subarray(0, -1)),
    new Response(image, { headers: { 'Content-Length': image.length + 1 } }),
    new Response(Buffer.concat([image, image])),
  ]
  const s = fixture(t, { maxBytes: image.length, request: () => responses.shift() })
  while (responses.length) {
    assert.equal((await s.resolve(id)).reason, 'invalid-webp')
    assert.equal(s.isNegativeCached(id), false)
    assert.deepEqual(readdirSync(s.iconsDir), [])
  }
})

test('12 个 ID 同时请求最多并发 4，同一 ID 合并为一次请求', async (t) => {
  let active = 0
  let peak = 0
  const s = fixture(t, {
    maxConcurrency: 99,
    async request() {
      peak = Math.max(peak, ++active)
      await delay(15)
      active--
      return new Response(image)
    },
  })
  const results = await Promise.all([...ids, ...ids, ...ids].map(s.resolve))
  assert.ok(results.every((r) => r.ok))
  assert.equal(peak, 4)
  assert.equal(s.calls.length, 12)
  assert.equal(new Set(s.calls).size, 12)
  assert.deepEqual(s.stats(), { active: 0, queued: 0, inFlight: 0, negativeCount: 0 })
  assert.deepEqual(readdirSync(s.iconsDir).sort(), ids.map((key) => key + '.webp').sort())
})

test('主图和网格图均为 404 才缓存一天，到期恢复请求', async (t) => {
  let now = 0
  const s = fixture(t, {
    now: () => now,
    request: () => now < DEFAULT_NEGATIVE_TTL_MS ? new Response(null, { status: 404 }) : new Response(image),
  })
  assert.equal(DEFAULT_NEGATIVE_TTL_MS, 86400000)
  const missing = await Promise.all([s.resolve(id), s.resolve(id)])
  assert.equal(missing[0].reason, 'not-found')
  assert.equal(s.calls.length, 2)
  now += DEFAULT_NEGATIVE_TTL_MS - 1
  assert.equal((await s.resolve(id)).cached, true)
  assert.equal(s.calls.length, 2)
  now++
  assert.equal((await s.resolve(id)).source, 'cdn')
  assert.equal(s.calls.length, 3)
  assert.equal(s.isNegativeCached(id), false)
})

test('500、网络错误和回退图的临时故障均可立即重试', async (t) => {
  const replies = [500, Error('offline'), 404, 503, 200]
  const s = fixture(t, {
    request() {
      const status = replies.shift()
      if (status instanceof Error) throw status
      return new Response(status === 200 ? image : null, { status })
    },
  })
  for (const reason of ['http-error', 'fetch-error', 'http-error']) {
    assert.equal((await s.resolve(id)).reason, reason)
    assert.equal(s.isNegativeCached(id), false)
    assert.equal(existsSync(s.file), false)
  }
  assert.equal((await s.resolve(id)).source, 'cdn')
  assert.equal(s.calls.length, 5)
})

test('无法替换目标时仍可显示下载的图标，并清理所有临时文件', async (t) => {
  const s = fixture(t)
  mkdirSync(s.file)
  assert.equal((await s.resolve(id)).source, 'cdn')
  assert.deepEqual(readdirSync(s.iconsDir), [id + '.webp'])
})
