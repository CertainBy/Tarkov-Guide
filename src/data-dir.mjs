import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const APPDATA_DIR_NAME = 'Tarkov-Guide'
export const LEGACY_APPDATA_DIR_NAME = 'TarkovPvEGuide'

function defaultProbeWrite(dir) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, '.probe-' + randomUUID())
  writeFileSync(file, '1', { flag: 'wx' })
  unlinkSync(file)
  return true
}

export function resolveDataDir({
  execDir,
  portableDir,
  appDataDir,
  envOverride,
  devRoot,
  isPackaged,
  probeWrite,
} = {}) {
  const override = envOverride?.trim()
  if (override) {
    const dir = resolve(override)
    mkdirSync(dir, { recursive: true })
    return { dir, source: 'override' }
  }
  const candidate = join(isPackaged ? portableDir || execDir : devRoot, 'data')
  try {
    if ((probeWrite || defaultProbeWrite)(candidate)) return { dir: resolve(candidate), source: 'portable' }
  } catch {
    // Installation directories may be read-only for the current user.
  }
  const dir = resolve(appDataDir, APPDATA_DIR_NAME)
  mkdirSync(dir, { recursive: true })
  return { dir, source: 'appdata' }
}

function migratedState(bytes, sanitizeState) {
  let state
  try {
    state = JSON.parse(bytes.toString('utf8'))
  } catch {
    // Keep the original bytes for the state store to quarantine.
    return bytes
  }
  if (!state || typeof state !== 'object' || Array.isArray(state)) return bytes
  return JSON.stringify(sanitizeState(state))
}

export function migrateLegacyDataDir({ targetDir, appDataDir, source, legacyDir, sanitizeState } = {}) {
  if (source === 'override') return { migrated: false, reason: 'override' }
  if (!targetDir) return { migrated: false, reason: 'no-target' }
  const to = resolve(targetDir)
  if (lstatSync(join(to, 'state.json'), { throwIfNoEntry: false })) {
    return { migrated: false, reason: 'existing-state' }
  }
  const from = legacyDir ? resolve(legacyDir) : appDataDir ? resolve(appDataDir, LEGACY_APPDATA_DIR_NAME) : ''
  if (!from || !statSync(from, { throwIfNoEntry: false })?.isDirectory()) {
    return { migrated: false, reason: 'no-legacy-dir' }
  }
  if (from === to) return { migrated: false, reason: 'same-directory' }

  // Commit state last so an interrupted migration can resume without replacing existing files.
  const files = []
  for (const name of ['window.json', 'screenshots.txt', 'logs.txt', 'prices.json', 'tasks.json', 'state.json']) {
    const src = join(from, name)
    const dest = join(to, name)
    if (lstatSync(dest, { throwIfNoEntry: false }) || !lstatSync(src, { throwIfNoEntry: false })?.isFile()) continue
    const bytes = readFileSync(src)
    const content = name === 'state.json' && sanitizeState ? migratedState(bytes, sanitizeState) : bytes
    writeAtomicSync(dest, content)
    files.push(name)
  }
  if (!files.length) return { migrated: false, reason: 'no-files' }
  return { migrated: true, from, to, files }
}

export function dataPaths(dir) {
  return {
    dir,
    state: join(dir, 'state.json'),
    screenshots: join(dir, 'screenshots.txt'),
    logs: join(dir, 'logs.txt'),
    prices: join(dir, 'prices.json'),
    tasks: join(dir, 'tasks.json'),
    window: join(dir, 'window.json'),
    icons: join(dir, 'icons'),
    taskGuides: join(dir, 'task-guides'),
  }
}

// File scanners can briefly hold a handle on Windows. Bound the wait even during shutdown.
function retrySync(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return operation()
    } catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code) || attempt >= 3) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * 2 ** attempt)
    }
  }
}

export function commitAtomicSync(temp, file) {
  retrySync(() => renameSync(temp, file))
}

export function writeAtomicSync(file, content, temp = file + '.part') {
  mkdirSync(dirname(file), { recursive: true })
  try {
    retrySync(() => writeFileSync(temp, content))
    commitAtomicSync(temp, file)
  } catch (error) {
    try {
      unlinkSync(temp)
    } catch {}
    throw error
  }
}
