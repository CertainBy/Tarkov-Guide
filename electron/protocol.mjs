import { protocol } from 'electron'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import {
  assetHeaders, resolveAssetPath, resolveIconRequest, resolveTaskGuidePaths, taskGuideResponse,
} from '../src/protocol-assets.mjs'

const missing = (headers) => new Response('Not Found', { status: 404, headers })

export function registerAssets({ webRoot, paths, itemIconCache, testHooks }) {
  const guidePaths = { dataTaskGuidesDir: paths.taskGuides, webTaskGuidesDir: join(webRoot, 'task-guides') }
  protocol.handle('app', async ({ url }) => {
    if (testHooks?.assetResponse) {
      const override = await testHooks.assetResponse(url)
      if (override?.abort) return Response.error()
      if (override) {
        return new Response(override.body, {
          status: override.status ?? 200,
          headers: assetHeaders(override.contentType || 'application/json; charset=utf-8'),
        })
      }
    }
    const icon = resolveIconRequest(url)
    if (icon) {
      const item = await itemIconCache.resolve(icon.id)
      if (!item.ok) return missing(assetHeaders('text/plain', 'no-store'))
      return new Response(item.bytes, { headers: assetHeaders(icon.mimeType, 'private, max-age=86400') })
    }
    const guide = resolveTaskGuidePaths(url, guidePaths)
    if (guide) return taskGuideResponse(guide)
    const asset = resolveAssetPath(url, webRoot)
    if (!asset) return missing()
    try {
      return new Response(await readFile(asset.filePath), { headers: assetHeaders(asset.mimeType) })
    } catch {
      return missing()
    }
  })
}
