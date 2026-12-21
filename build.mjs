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
  define: { 'import.meta.url': 'uetBundleUrl' },
  banner: { js: "const uetBundleUrl = require('node:url').pathToFileURL(__filename).href" },
  outfile,
})

const bundledLicenses = ['@modelcontextprotocol/core', '@modelcontextprotocol/server', '@opentelemetry/api', 'zod', 'unpdf']
  .map((name) => `${name}/LICENSE`)
bundledLicenses.push(
  'unpdf/dist/licenses/LICENSE_PDFJS',
  '@hyzyla/pdfium/LICENSE.md',
  '@hyzyla/pdfium/THIRD_PARTY_NOTICES.md',
  'pngjs/LICENSE',
)
for (const name of bundledLicenses) {
  const license = await readFile(`node_modules/${name}`, 'utf8')
  const comment = license.split(/\r?\n/).map((line) => `// ${line}`.trimEnd()).join('\n')
  await appendFile(outfile, `\n// ${name}\n${comment}\n`)
}

// Gói plugin dùng cùng bản chạy và thông tin giấy phép.
await mkdir(dirname(pluginOutfile), { recursive: true })
await copyFile(outfile, pluginOutfile)
await copyFile('plugins/uet-portal-mcp/server/schedule-homework.ps1', 'dist/schedule-homework.ps1')
