import { appendFile, readFile } from 'node:fs/promises'
import { build } from 'esbuild'

const outfile = 'dist/uet-portal-mcp.cjs'

await build({
  entryPoints: ['server.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile,
})

const bundledPackages = ['@modelcontextprotocol/core', '@modelcontextprotocol/server', '@opentelemetry/api', 'zod']
for (const name of bundledPackages) {
  const license = await readFile(`node_modules/${name}/LICENSE`, 'utf8')
  const comment = license.split(/\r?\n/).map((line) => `// ${line}`).join('\n')
  await appendFile(outfile, `\n// ${name}\n${comment}\n`)
}
