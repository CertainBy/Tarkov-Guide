import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGuideServer } from '../server.mjs'
import { screenshotFolders } from '../screenshot-folders.mjs'

// Never reconfigure a player's running service or open a real OS dialog from browser tests.
export async function testGuide(picker = null) {
  const root = mkdtempSync(join(tmpdir(), 'pve-'))
  const logs = join(root, 'Logs')
  const game = join(root, '游戏截图')
  const config = join(root, '.local', 'screenshots.txt')
  const options = { config, defaults: [game], picker }
  mkdirSync(logs)
  mkdirSync(game)
  const server = createGuideServer({ logs, directories: screenshotFolders(options) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    root,
    logs,
    game,
    config,
    options,
    origin: 'http://127.0.0.1:' + server.address().port,
    async close() {
      await new Promise((resolve) => server.close(resolve))
      rmSync(root, { recursive: true, force: true })
    },
  }
}
