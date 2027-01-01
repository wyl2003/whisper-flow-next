import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const rootDir = resolve(__dirname, '..')
const testEntry = resolve(rootDir, 'src/lib/__tests__/tinyasr-models.test.ts')

const tempDir = mkdtempSync(join(tmpdir(), 'tinyasr-test-'))
const bundledTestFile = join(tempDir, 'tinyasr-models.test.mjs')

try {
  await build({
    entryPoints: [testEntry],
    outfile: bundledTestFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: ['node20'],
    sourcemap: 'inline',
    logLevel: 'silent',
  })

  const result = spawnSync(process.execPath, ['--test', bundledTestFile], {
    stdio: 'inherit',
  })

  if (result.error) {
    throw result.error
  }

  process.exitCode = result.status ?? 1
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}
