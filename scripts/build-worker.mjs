import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const rootDir = resolve(__dirname, '..')
const outDir = resolve(rootDir, 'public/workers')
const workers = [
  {
    name: 'WebGPU',
    entryPoint: resolve(rootDir, 'src/workers/webgpu-transcriber.worker.ts'),
    outfile: resolve(outDir, 'webgpu-transcriber.worker.js'),
  },
  {
    name: 'TinyASR',
    entryPoint: resolve(rootDir, 'src/workers/tinyasr-transcriber.worker.ts'),
    outfile: resolve(outDir, 'tinyasr-transcriber.worker.js'),
  },
]

async function buildWorkers() {
  await mkdir(outDir, { recursive: true })

  const isDev = process.env.NODE_ENV === 'development'
  const define = {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'process.env.NEXT_PUBLIC_HF_ENDPOINT': JSON.stringify(
      process.env.NEXT_PUBLIC_HF_ENDPOINT ?? ''
    ),
  }

  await Promise.all(
    workers.map((worker) =>
      build({
        entryPoints: [worker.entryPoint],
        outfile: worker.outfile,
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: ['es2022'],
        minify: !isDev,
        sourcemap: isDev ? 'inline' : false,
        define,
        logLevel: 'info',
      })
    )
  )
}

buildWorkers().catch((error) => {
  console.error('Failed to build transcription workers:', error)
  process.exitCode = 1
})
