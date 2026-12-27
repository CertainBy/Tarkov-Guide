import { localStamp } from '../web/core.js'

export function shotName(suffix, time = Date.now()) {
  const stamp = localStamp(new Date(time))
  return stamp.slice(0, 10) + '[' + stamp.slice(11, 16).replace(':', '-') + ']_' + suffix
}
