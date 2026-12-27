import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const [, , suite, ...flags] = process.argv
if (!['all', 'node', 'scripts'].includes(suite)) throw Error('请指定 all、node 或 scripts')
const files = readdirSync('tests').filter((name) => {
  if (!name.endsWith('.test.mjs')) return false
  const usesPython = name.endsWith('-scripts.test.mjs') || name === 'wiki-scan.test.mjs'
  return suite === 'all' || usesPython === (suite === 'scripts')
})
if (!files.length) throw Error('未找到测试文件')
if (suite !== 'node') {
  const check = spawnSync('python', ['-c', `
import sys
try:
    from PIL import Image, features
except ImportError:
    sys.exit("Pillow with WebP support required")
if not hasattr(Image.Image, "has_transparency_data") or not features.check("webp"):
    sys.exit("Pillow with WebP support required")
import requests
`], { stdio: 'inherit' })
  if (check.status !== 0) {
    console.error(check.error ? '找不到 python 命令，请安装 Python 3 并添加到 PATH。'
      : '请检查上方缺失的依赖，运行 python -m pip install -U Pillow requests。')
    console.error('仅运行纯 Node 测试可使用 npm run test:node。')
    process.exit(1)
  }
}
const result = spawnSync(process.execPath, ['--test', ...flags, ...files.map((file) => join('tests', file))],
  { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
