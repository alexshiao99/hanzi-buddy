/** Works in the main process, in tests and in the window (which has no `process`). */
export const IS_MAC = typeof process !== 'undefined' && process.platform ? process.platform === 'darwin' : navigator.userAgent.includes('Macintosh');
