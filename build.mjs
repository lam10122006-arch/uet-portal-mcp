import { appendFile, copyFile, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { build } from 'esbuild'

const outfile = 'dist/uet-portal-mcp.cjs'
const pluginOutfile = 'plugins/uet-portal-mcp/server/uet-portal-mcp.cjs'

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
  const comment = license.split(/\r?\n/).map((line) => `// ${line}`.trimEnd()).join('\n')
  await appendFile(outfile, `\n// ${name}\n${comment}\n`)
}

// Gói plugin dùng cùng bản chạy và thông tin giấy phép.
await mkdir(dirname(pluginOutfile), { recursive: true })
await copyFile(outfile, pluginOutfile)
