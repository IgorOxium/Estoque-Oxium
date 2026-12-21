import { spawn } from 'node:child_process'
import path from 'node:path'

const args = process.argv.slice(2)
const nextBin = path.resolve(process.cwd(), 'node_modules/next/dist/bin/next')

const env = { ...process.env }
if (process.allowedNodeEnvironmentFlags.has('--use-system-ca')) {
  const existing = (env.NODE_OPTIONS ?? '').trim()
  if (!existing.includes('--use-system-ca')) {
    env.NODE_OPTIONS = existing ? `${existing} --use-system-ca` : '--use-system-ca'
  }
}

const child = spawn(process.execPath, [nextBin, ...args], {
  stdio: 'inherit',
  env,
})

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
  } else {
    process.exit(code ?? 0)
  }
})
