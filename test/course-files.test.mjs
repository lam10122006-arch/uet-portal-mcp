import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const courseId = '9007199254740993'
const fixtureUrl = new URL('./course-files-fixture.mjs', import.meta.url).href
const sourceServer = fileURLToPath(new URL('../server.mjs', import.meta.url))

async function connect() {
  const pluginRoot = process.env.UET_MCP_TEST_PLUGIN_ROOT
  let command = process.execPath
  let args = ['--import', fixtureUrl, process.env.UET_MCP_TEST_SERVER ?? sourceServer]
  let cwd
  let env = { UET_PORTAL_TOKEN: 'test-token' }
  if (pluginRoot) {
    const manifest = JSON.parse(await readFile(join(pluginRoot, '.mcp.json'), 'utf8'))
    const server = manifest.mcpServers.uet_portal
    command = server.command
    args = server.args
    cwd = resolve(pluginRoot, server.cwd)
    env = { ...server.env, ...env, NODE_OPTIONS: [server.env?.NODE_OPTIONS, '--import=' + fixtureUrl].filter(Boolean).join(' ') }
  }
  const client = new Client({ name: 'uet-course-files-e2e', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command, args, cwd, env }))
  return client
}

function resultData(result) {
  assert.equal(result.isError, undefined, JSON.stringify(result.content))
  return result.structuredContent ?? JSON.parse(result.content[0].text)
}

test('E2E tìm tệp theo tên, giữ bộ lọc khi phân trang và đọc từng trang PDF thật qua CDN', async () => {
  const client = await connect()
  try {
    const available = await client.listTools()
    for (const name of ['list_course_files', 'read_course_pdf']) {
      const tool = available.tools.find((tool) => tool.name === name)
      assert.ok(tool, 'Cần công bố công cụ ' + name)
      assert.equal(tool.annotations.readOnlyHint, true)
    }
    const first = resultData(await client.callTool({
      name: 'list_course_files', arguments: { course_id: courseId, query: 'Lab', limit: 1 },
    }))
    assert.equal(first.items[0].id, '1611590')
    assert.equal(first.items[0].name, 'Lab2.pdf')
    assert.equal(first.items[0].content_type, 'application/pdf')
    assert.ok(first.items[0].size > 0)
    assert.equal(first.items[0].url, 'https://portal.uet.vnu.edu.vn/courses/' + courseId + '/files?preview=1611590')
    assert.ok(first.next_cursor)
    const second = resultData(await client.callTool({
      name: 'list_course_files', arguments: { course_id: courseId, query: 'Lab', limit: 1, cursor: first.next_cursor },
    }))
    assert.equal(second.items[0].name, 'Lab3.pdf')
    assert.equal(second.next_cursor, null)

    const pdf = resultData(await client.callTool({
      name: 'read_course_pdf', arguments: { course_id: courseId, file_id: '1611590', max_pages: 1 },
    }))
    assert.equal(pdf.file.id, '1611590')
    assert.equal(pdf.total_pages, 3)
    assert.equal(pdf.pages.length, 1)
    assert.equal(pdf.pages[0].page, 1)
    assert.equal(pdf.pages[0].truncated, false)
    assert.match(pdf.pages[0].text, /Laboratory 2: Basic combinational circuits/)
    assert.equal(pdf.next_page, 2)
    const pageTwo = resultData(await client.callTool({
      name: 'read_course_pdf', arguments: { course_id: courseId, file_id: '1611590', start_page: 2, max_pages: 1 },
    }))
    assert.match(pageTwo.pages[0].text, /Comparator, priority encoder and barrel shifter/)
    assert.equal(pageTwo.next_page, 3)
    const pageThree = resultData(await client.callTool({
      name: 'read_course_pdf', arguments: { course_id: courseId, file_id: '1611590', start_page: 3 },
    }))
    assert.equal(pageThree.pages[0].text.length, 8000)
    assert.equal(/^A+$/.test(pageThree.pages[0].text), true)
    assert.equal(pageThree.pages[0].truncated, true)
    assert.equal(pageThree.next_page, null)
    assert.doesNotMatch(JSON.stringify(pdf), /test-verifier|test-token/)
  } finally {
    await client.close()
  }
})

test('E2E đọc PDF trả lỗi rõ cho thiếu quyền, tệp khác PDF, chuyển hướng lạ và số trang sai', async () => {
  const client = await connect()
  try {
    for (const [fileId, expectedCode, extra] of [
      ['1611591', 'FORBIDDEN'],
      ['1611592', 'UNSUPPORTED_FILE_TYPE'],
      ['1611593', 'UNSAFE_FILE_URL'],
      ['1611594', 'INVALID_PDF'],
      ['1611596', 'NOT_FOUND'],
      ['1611597', 'UNSAFE_FILE_URL'],
      ['1611590', 'PAGE_OUT_OF_RANGE', { start_page: 4 }],
    ]) {
      const result = await client.callTool({
        name: 'read_course_pdf', arguments: { course_id: courseId, file_id: fileId, ...extra },
      })
      assert.equal(result.isError, true)
      const data = JSON.parse(result.content[0].text)
      assert.equal(data.code, expectedCode, 'Sai mã lỗi của tệp ' + fileId)
      assert.doesNotMatch(JSON.stringify(data), /test-token|test-verifier/)
    }
  } finally {
    await client.close()
  }
})
