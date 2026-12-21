import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { PNG } from 'pngjs'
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

test('E2E đọc trang PDF dạng ảnh trả PNG có đủ màu và giới hạn kích thước qua MCP', async () => {
  const client = await connect()
  try {
    const scanText = resultData(await client.callTool({
      name: 'read_course_pdf', arguments: { course_id: courseId, file_id: '1611590', start_page: 4 },
    }))
    assert.equal(scanText.pages[0].text, '')
    const result = await client.callTool({
      name: 'read_course_pdf_page', arguments: { course_id: courseId, file_id: '1611590', page: 4 },
    })
    const metadata = resultData(result)
    assert.deepEqual(JSON.parse(result.content.find((item) => item.type === 'text').text), metadata)
    assert.equal(metadata.file.id, '1611590')
    assert.equal(metadata.page, 4)
    assert.equal(metadata.total_pages, 4)
    assert.equal(metadata.next_page, null)
    const images = result.content.filter((item) => item.type === 'image')
    assert.equal(images.length, 1)
    assert.equal(images[0].mimeType, 'image/png')
    const pixels = PNG.sync.read(Buffer.from(images[0].data, 'base64'))
    const colorAt = (x, y) => {
      const offset = (Math.floor(pixels.height * y) * pixels.width + Math.floor(pixels.width * x)) * 4
      return [...pixels.data.subarray(offset, offset + 3)]
    }
    assert.equal(metadata.width, pixels.width)
    assert.equal(metadata.height, pixels.height)
    assert.ok(Math.max(pixels.width, pixels.height) <= 1600)
    assert.deepEqual(colorAt(0.25, 0.25), [255, 0, 0])
    assert.deepEqual(colorAt(0.75, 0.25), [0, 255, 0])
    assert.deepEqual(colorAt(0.25, 0.75), [0, 0, 255])
    assert.deepEqual(colorAt(0.75, 0.75), [255, 255, 0])
    assert.doesNotMatch(JSON.stringify(metadata), /test-verifier|test-token|data:image/)

    const first = resultData(await client.callTool({
      name: 'read_course_pdf_page', arguments: { course_id: courseId, file_id: '1611590' },
    }))
    assert.equal(first.page, 1)
    assert.equal(first.next_page, 2)
    const wide = resultData(await client.callTool({
      name: 'read_course_pdf_page', arguments: { course_id: courseId, file_id: '1611590', page: 3 },
    }))
    assert.ok(wide.width > wide.height)
    assert.ok(wide.width <= 1600 && wide.height > 0)
  } finally {
    await client.close()
  }
})

test('E2E trang PDF dạng ảnh giữ lỗi quyền, URL an toàn, tệp hỏng và kiểm tra đầu vào', async () => {
  const client = await connect()
  try {
    for (const [fileId, code, extra] of [
      ['1611591', 'FORBIDDEN'], ['1611592', 'UNSUPPORTED_FILE_TYPE'],
      ['1611593', 'UNSAFE_FILE_URL'], ['1611594', 'INVALID_PDF'],
      ['1611596', 'NOT_FOUND'], ['1611597', 'UNSAFE_FILE_URL'],
      ['1611590', 'PAGE_OUT_OF_RANGE', { page: 5 }],
    ]) {
      const result = await client.callTool({
        name: 'read_course_pdf_page', arguments: { course_id: courseId, file_id: fileId, ...extra },
      })
      assert.equal(result.isError, true)
      assert.equal(JSON.parse(result.content[0].text).code, code)
      assert.equal(result.content.some((item) => item.type === 'image'), false)
      assert.doesNotMatch(JSON.stringify(result.content), /test-token|test-verifier/)
    }
    for (const page of [0, -1, 1.5]) {
      const result = await client.callTool({
        name: 'read_course_pdf_page', arguments: { course_id: courseId, file_id: '1611590', page },
      })
      assert.equal(result.isError, true)
      assert.equal(result.content.some((item) => item.type === 'image'), false)
    }
  } finally {
    await client.close()
  }
})

test('E2E tìm tệp theo tên, giữ bộ lọc khi phân trang và đọc từng trang PDF thật qua CDN', async () => {
  const client = await connect()
  try {
    const available = await client.listTools()
    for (const name of ['list_course_files', 'read_course_pdf', 'read_course_pdf_page']) {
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
    assert.equal(pdf.total_pages, 4)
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
      name: 'read_course_pdf', arguments: { course_id: courseId, file_id: '1611590', start_page: 3, max_pages: 1 },
    }))
    assert.equal(pageThree.pages[0].text.length, 8000)
    assert.equal(/^A+$/.test(pageThree.pages[0].text), true)
    assert.equal(pageThree.pages[0].truncated, true)
    assert.equal(pageThree.next_page, 4)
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
      ['1611590', 'PAGE_OUT_OF_RANGE', { start_page: 5 }],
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
