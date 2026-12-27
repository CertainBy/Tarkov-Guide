import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildTaskCatalog, catalogSources, serializeCatalog, validateCatalog } from '../src/task-catalog.mjs'
import { writeAtomicSync } from '../src/data-dir.mjs'

const work = process.env.TARKOV_WORK_DIR || '.work'
const read = (dir, name) => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'))
const mapKeys = Object.keys(read('web', 'maps'))
const sources = Object.fromEntries(catalogSources.map((key) => [key, read(work, key)]))
const catalog = buildTaskCatalog(sources, { mapKeys, requireTitles: true })
const bundled = existsSync(join('web', 'tasks.json')) && existsSync(join('web', 'items.json'))
  ? { tasks: read('web', 'tasks'), items: read('web', 'items') }
  : undefined
validateCatalog(catalog, { mapKeys, bundled })
for (const key of ['tasks', 'items']) writeAtomicSync(join('web', key + '.json'), serializeCatalog(catalog[key]))
