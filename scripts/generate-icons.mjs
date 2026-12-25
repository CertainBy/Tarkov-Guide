import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const logoSvg = readFileSync(join(root, 'web', 'logo.svg'), 'utf8')
const buildDir = join(root, 'build')
mkdirSync(buildDir, { recursive: true })

function extractSvgInner(svg) {
  const match = svg.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i)
  if (!match) throw new Error('Invalid web/logo.svg')
  return match[1]
}

function appIconSvg() {
  const inner = extractSvgInner(logoSvg)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1b2326"/>
      <stop offset="100%" stop-color="#101517"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#fad575"/>
      <stop offset="100%" stop-color="#e4b144"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="52" fill="url(#bg)"/>
  <rect x="11" y="11" width="234" height="234" rx="49" fill="none" stroke="#f3c55d" stroke-opacity="0.34" stroke-width="4"/>
  <g transform="translate(36 34) scale(3.8333)" fill="url(#gold)">
    ${inner}
  </g>
</svg>`
}

function trayIconSvg() {
  const inner = extractSvgInner(logoSvg)
  // High-contrast gold emblem with subtle dark outer halo so it stays crisp on both light and dark Windows taskbars.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <g transform="translate(4 3) scale(1.1667)" fill="#14191b" stroke="#14191b" stroke-width="3.2" stroke-linejoin="round">
    ${inner}
  </g>
  <g transform="translate(4 3) scale(1.1667)" fill="#f5c95c">
    ${inner}
  </g>
</svg>`
}

function encodeBmpEntry(width, height, rgba) {
  const headerSize = 40
  const pixelBytes = width * height * 4
  const maskStride = Math.ceil(width / 32) * 4
  const maskBytes = maskStride * height
  const buf = Buffer.alloc(headerSize + pixelBytes + maskBytes)

  // BITMAPINFOHEADER
  buf.writeUInt32LE(headerSize, 0)
  buf.writeInt32LE(width, 4)
  buf.writeInt32LE(height * 2, 8) // XOR + AND height combined in ICO
  buf.writeUInt16LE(1, 12) // planes
  buf.writeUInt16LE(32, 14) // 32bpp BGRA
  buf.writeUInt32LE(0, 16) // BI_RGB
  buf.writeUInt32LE(pixelBytes + maskBytes, 20)

  // Bottom-up BGRA pixels
  let offset = headerSize
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      buf[offset++] = rgba[i + 2] // B
      buf[offset++] = rgba[i + 1] // G
      buf[offset++] = rgba[i] // R
      buf[offset++] = rgba[i + 3] // A
    }
  }

  // Bottom-up 1-bit AND mask (1 = transparent when alpha === 0)
  const maskStart = headerSize + pixelBytes
  for (let y = height - 1; y >= 0; y--) {
    const rowOffset = maskStart + (height - 1 - y) * maskStride
    for (let x = 0; x < width; x++) {
      const alpha = rgba[(y * width + x) * 4 + 3]
      if (alpha < 128) {
        buf[rowOffset + (x >> 3)] |= 0x80 >> (x & 7)
      }
    }
  }
  return buf
}

function encodeIco(entries) {
  const count = entries.length
  const dirSize = 6 + count * 16
  let dataOffset = dirSize
  const header = Buffer.alloc(dirSize)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type 1 = ICO
  header.writeUInt16LE(count, 4)

  const chunks = [header]
  entries.forEach((entry, index) => {
    const pos = 6 + index * 16
    header[pos] = entry.size >= 256 ? 0 : entry.size
    header[pos + 1] = entry.size >= 256 ? 0 : entry.size
    header[pos + 2] = 0 // color palette
    header[pos + 3] = 0
    header.writeUInt16LE(1, pos + 4) // color planes
    header.writeUInt16LE(32, pos + 6) // bpp
    header.writeUInt32LE(entry.buffer.length, pos + 8)
    header.writeUInt32LE(dataOffset, pos + 12)
    dataOffset += entry.buffer.length
    chunks.push(entry.buffer)
  })
  return Buffer.concat(chunks)
}

async function renderSizes(page, svg, sizes) {
  const dataUrl = 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64')
  const rendered = []
  for (const size of sizes) {
    const { rgba, pngBase64 } = await page.evaluate(
      async ({ src, size }) => {
        const img = new Image()
        img.src = src
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(img, 0, 0, size, size)
        const data = ctx.getImageData(0, 0, size, size).data
        const pngUrl = canvas.toDataURL('image/png')
        return {
          rgba: Array.from(data),
          pngBase64: pngUrl.slice(pngUrl.indexOf(',') + 1),
        }
      },
      { src: dataUrl, size },
    )
    const pngBuffer = Buffer.from(pngBase64, 'base64')
    // Use standard 32-bit DIB for <=128px (maximum Win32/NSIS/rcedit compatibility) and PNG for 256px.
    const buffer = size >= 256 ? pngBuffer : encodeBmpEntry(size, size, Uint8Array.from(rgba))
    rendered.push({ size, buffer, pngBuffer })
  }
  return rendered
}

async function main() {
  let browser
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
  } catch {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
  }
  try {
    const page = await browser.newPage()
    await page.setContent('<!doctype html><html><body></body></html>')

    const appEntries = await renderSizes(page, appIconSvg(), [16, 24, 32, 48, 64, 128, 256])
    writeFileSync(join(buildDir, 'icon.ico'), encodeIco(appEntries))
    writeFileSync(join(buildDir, 'icon.png'), appEntries.at(-1).pngBuffer)

    const trayEntries = await renderSizes(page, trayIconSvg(), [16, 24, 32, 48])
    writeFileSync(join(buildDir, 'tray.ico'), encodeIco(trayEntries))
    writeFileSync(join(buildDir, 'tray.png'), trayEntries.at(-1).pngBuffer)

    console.log('Generated build/icon.ico, build/icon.png, build/tray.ico, build/tray.png')
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
