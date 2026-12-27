import { parentPort } from 'node:worker_threads'
import { createScanRuntime } from './desktop-monitor.mjs'

const scanner = createScanRuntime((kind, paths) => parentPort.postMessage({ kind, paths }))
parentPort.on('message', (message) => {
  const { id } = message
  try {
    parentPort.postMessage({ id, ...scanner.run(message) })
  } catch (error) {
    parentPort.postMessage({ id, error: error.message })
  }
})
parentPort.on('close', () => scanner.close())
