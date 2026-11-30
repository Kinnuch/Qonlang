import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** The binary stays in the isolated temporary profile, never in out/ or the application. */
export function compileNativeMacKeys(directory) {
  if (process.platform !== 'darwin') return null
  const binaries = [...new Set([process.execPath, fs.realpathSync(process.execPath)])]
  const headers = binaries
    .flatMap((binary) => [
      path.resolve(path.dirname(binary), '../include/node'),
      path.resolve(path.dirname(binary), 'include/node')
    ])
    .find((candidate) => fs.existsSync(path.join(candidate, 'node_api.h')))
  if (!headers)
    throw Error('Native macOS smoke needs node_api.h from the installed Node distribution')
  const source = fileURLToPath(new URL('./macos-native-keys.mm', import.meta.url))
  const addon = path.join(directory, 'macos-native-keys.node')
  const result = spawnSync(
    '/usr/bin/xcrun',
    [
      'clang++',
      '-std=c++17',
      '-fobjc-arc',
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-I',
      headers,
      '-framework',
      'AppKit',
      source,
      '-o',
      addon
    ],
    { encoding: 'utf8', timeout: 60000 }
  )
  if (result.error) throw result.error
  if (result.status !== 0)
    throw Error('Native macOS keyboard helper compilation failed: ' + result.stderr)
  return addon
}
