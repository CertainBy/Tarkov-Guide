export const month = /^\d{4}-(?:0[1-9]|1[0-2])$/
export const keyOf = (path) => process.platform === 'win32' ? path.toLowerCase() : path
export const session = /^log_/i
