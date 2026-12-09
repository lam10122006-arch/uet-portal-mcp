import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const serverPath = process.env.UET_MCP_TEST_SERVER ?? fileURLToPath(new URL('../server.mjs', import.meta.url))
const fixtureUrl = new URL('./portal-fixture.mjs', import.meta.url).href

test('máy chủ stdio công bố quyền đọc/ghi và gọi được qua MCP bằng fixture', async () => {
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
      'list_discussions',
      'open_token_setup',
      'post_discussion_reply',
      'submit_assignment',
    ])
    for (const tool of tools) {
      const writes = ['submit_assignment', 'post_discussion_reply'].includes(tool.name)
      assert.equal(tool.annotations.readOnlyHint, !writes && tool.name !== 'open_token_setup')
      if (writes) {
        assert.equal(tool.annotations.idempotentHint, false)
        assert.equal(tool.annotations.destructiveHint, tool.name === 'submit_assignment')
        assert.match(tool.description, /xin phép/)
      }
    }
    if (process.platform === 'win32') {
      const setup = await client.callTool({ name: 'open_token_setup', arguments: {} })
      assert.equal(JSON.parse(setup.content[0].text).code, 'TOKEN_ENVIRONMENT_ACTIVE')
    }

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
    assert.deepEqual(assignments.structuredContent.items.map(({ id, score, grade, points_possible }) => ({
      id, score, grade, points_possible,
    })), [
      { id: '8', score: 8.5, grade: '8.5', points_possible: 10 },
      { id: '11', score: 0, grade: '0', points_possible: 20 },
      { id: '12', score: null, grade: null, points_possible: 10 },
      { id: '13', score: null, grade: null, points_possible: 10 },
    ])
    assert.ok(assignments.structuredContent.items.every((assignment) => !Object.hasOwn(assignment, 'submission')))

    const announcements = await client.callTool({
      name: 'list_announcements', arguments: { course_id: '9007199254740993', days: 7 },
    })
    assert.equal(announcements.structuredContent.items[0].title, 'Đổi phòng học')

    const discussions = await client.callTool({
      name: 'list_discussions', arguments: { course_id: '9007199254740993' },
    })
    assert.deepEqual(discussions.structuredContent, {
      items: [{ id: '9', title: 'Trao đổi tuần 1', url: 'https://portal.uet.vnu.edu.vn/courses/9007199254740993/discussion_topics/9' }],
      has_more: false,
    })

    for (const args of [
      {}, { text: 'Nội dung', url: 'https://example.invalid' }, { text: '   ' },
      { url: '/relative' }, { url: 'javascript:alert(1)' }, { url: 'ftp://example.invalid' },
      { url: 'https://user:password@example.invalid' }, { text: 'Nội dung', extra: true },
    ]) {
      const invalidSubmission = await client.callTool({
        name: 'submit_assignment', arguments: { course_id: '9007199254740993', assignment_id: '8', ...args },
      })
      assert.equal(invalidSubmission.isError, true)
      assert.match(invalidSubmission.content[0].text, /Input validation error/)
    }
    for (const args of [{ topic_id: '../9', message: 'x' }, { topic_id: '9', message: '   ' }]) {
      const invalidReply = await client.callTool({
        name: 'post_discussion_reply', arguments: { course_id: '9007199254740993', ...args },
      })
      assert.equal(invalidReply.isError, true)
      assert.match(invalidReply.content[0].text, /Input validation error/)
    }

    const submission = await client.callTool({
      name: 'submit_assignment', arguments: { course_id: '9007199254740993', assignment_id: '8', text: '<b>Bài làm</b>' },
    })
    assert.deepEqual(submission.structuredContent, {
      confirmed: true, course_id: '9007199254740993', assignment_id: '8', submission_id: '80',
      submission_type: 'online_text_entry', url: 'https://portal.uet.vnu.edu.vn/courses/9007199254740993/assignments/8/submissions/42',
    })
    const reply = await client.callTool({
      name: 'post_discussion_reply', arguments: { course_id: '9007199254740993', topic_id: '9', message: 'Ý kiến & góp ý' },
    })
    assert.deepEqual(reply.structuredContent, {
      confirmed: true, course_id: '9007199254740993', topic_id: '9', entry_id: '90',
      url: 'https://portal.uet.vnu.edu.vn/courses/9007199254740993/discussion_topics/9',
    })

    const invalid = await client.callTool({
      name: 'list_assignments', arguments: { course_id: '../accounts' },
    })
    assert.equal(invalid.isError, true)
  } finally {
    await client.close()
  }
})

test('lưu token từ trang cài đặt và đọc lại bằng MCP trên Windows', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'uet-mcp-setup-test-'))
  const tokenFile = join(directory, 'uet-portal.token')
  const client = new Client({ name: 'uet-portal-setup-test', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', fixtureUrl, serverPath],
    env: { UET_PORTAL_TOKEN: '', UET_PORTAL_TOKEN_FILE: tokenFile },
  })
  try {
    await client.connect(transport)
    const before = await client.callTool({ name: 'check_connection', arguments: {} })
    assert.equal(JSON.parse(before.content[0].text).code, 'TOKEN_REQUIRED')

    for (let index = 0; index < 2; index += 1) {
      const setup = await client.callTool({ name: 'open_token_setup', arguments: {} })
      assert.ok(setup.structuredContent?.url, 'Cần nhận được liên kết thiết lập trên máy')
      const url = new URL(setup.structuredContent.url)
      assert.equal(url.hostname, '127.0.0.1')

      const form = await fetch(url)
      assert.equal(form.status, 200)
      assert.match(await form.text(), /type="password"/i)
      const result = await fetch(url, {
        method: 'POST',
        headers: { Origin: url.origin },
        body: new URLSearchParams({ token: 'test-token' }),
      })
      assert.equal(result.status, 200)
      assert.doesNotMatch(await result.text(), /test-token/)
    }

    assert.doesNotMatch(await readFile(tokenFile, 'utf8'), /test-token/)
    const after = await client.callTool({ name: 'check_connection', arguments: {} })
    assert.equal(after.structuredContent?.connected, true)
  } finally {
    await client.close()
    await rm(tokenFile, { force: true })
    await rmdir(directory)
  }
})
