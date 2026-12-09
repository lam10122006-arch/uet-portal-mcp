import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const serverPath = process.env.UET_MCP_TEST_SERVER ?? fileURLToPath(new URL('../server.mjs', import.meta.url))
const fixtureUrl = new URL('./portal-fixture.mjs', import.meta.url).href

test('máy chủ stdio công bố công cụ chỉ đọc và gọi được qua MCP', async () => {
  const client = new Client({ name: 'uet-portal-test', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', fixtureUrl, serverPath],
    env: { UET_PORTAL_TOKEN: 'test-token' },
  })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map(({ name }) => name).sort(), [
      'check_connection',
      'list_announcements',
      'list_assignments',
      'list_courses',
    ])
    assert.ok(tools.every(({ annotations }) => annotations.readOnlyHint))

    const check = await client.callTool({ name: 'check_connection', arguments: {} })
    assert.deepEqual(check.structuredContent, {
      connected: true,
      portal: 'https://portal.uet.vnu.edu.vn',
      account: { id: '42', name: 'Tài khoản kiểm thử' },
    })

    const courses = await client.callTool({ name: 'list_courses', arguments: {} })
    assert.equal(courses.structuredContent.items[0].name, 'Cấu trúc dữ liệu')
    assert.equal(courses.structuredContent.items[0].id, '9007199254740993')

    const assignments = await client.callTool({
      name: 'list_assignments', arguments: { course_id: '9007199254740993' },
    })
    assert.equal(assignments.structuredContent.items[0].due_at, '2026-12-11T16:59:00Z')

    const announcements = await client.callTool({
      name: 'list_announcements', arguments: { course_id: '9007199254740993', days: 7 },
    })
    assert.equal(announcements.structuredContent.items[0].title, 'Đổi phòng học')

    const invalid = await client.callTool({
      name: 'list_assignments', arguments: { course_id: '../accounts' },
    })
    assert.equal(invalid.isError, true)
  } finally {
    await client.close()
  }
})
