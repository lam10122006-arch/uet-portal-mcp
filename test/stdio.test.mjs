import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const serverPath = process.env.UET_MCP_TEST_SERVER ?? fileURLToPath(new URL('../server.mjs', import.meta.url))
const fixtureUrl = new URL('./portal-fixture.mjs', import.meta.url).href
const pluginRoot = process.env.UET_MCP_TEST_PLUGIN_ROOT

async function createFixtureTransport(env = { UET_PORTAL_TOKEN: 'test-token' }) {
  if (!pluginRoot) {
    return new StdioClientTransport({
      command: process.execPath,
      args: ['--import', fixtureUrl, serverPath],
      env,
    })
  }

  // Dùng nguyên lệnh của plugin đã cài; chỉ chèn fixture vào môi trường kiểm thử.
  const manifest = JSON.parse(await readFile(join(pluginRoot, '.mcp.json'), 'utf8'))
  const server = manifest.mcpServers?.uet_portal
  assert.ok(server?.command, 'Manifest plugin đã cài phải khai báo máy chủ uet_portal')
  assert.ok(Array.isArray(server.args), 'Manifest plugin đã cài phải khai báo args')
  assert.equal(typeof server.cwd, 'string', 'Manifest plugin đã cài phải khai báo cwd')
  const fixtureOptions = `--import=${fixtureUrl}`
  return new StdioClientTransport({
    command: server.command,
    args: server.args,
    cwd: resolve(pluginRoot, server.cwd),
    env: {
      ...(server.env ?? {}),
      ...env,
      NODE_OPTIONS: [server.env?.NODE_OPTIONS, fixtureOptions].filter(Boolean).join(' '),
    },
  })
}

test('máy chủ stdio công bố quyền đọc/ghi và gọi được qua MCP bằng fixture', async () => {
  const client = new Client({ name: 'uet-portal-test', version: '1.0.0' })
  const transport = await createFixtureTransport()
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map(({ name }) => name).sort(), [
      'cancel_homework',
      'check_connection',
      'check_homework_link',
      'delete_discussion_entry',
      'get_homework',
      'get_homework_settings',
      'get_inbox_conversation',
      'list_announcements',
      'list_assignments',
      'list_course_files',
      'list_course_members',
      'list_course_roles',
      'list_courses',
      'list_discussion_entries',
      'list_discussions',
      'list_inbox_conversations',
      'list_upcoming_assignments',
      'open_token_setup',
      'post_discussion_reply',
      'preview_homework',
      'read_course_pdf',
      'read_course_pdf_page',
      'read_homework_pdf',
      'record_homework_notice',
      'review_homework',
      'schedule_homework',
      'search_inbox_recipients',
      'send_inbox_message',
      'set_homework_enabled',
      'submit_assignment',
      'update_discussion_entry',
    ])
    for (const tool of tools) {
      const writes = ['submit_assignment', 'post_discussion_reply', 'update_discussion_entry', 'delete_discussion_entry', 'send_inbox_message', 'cancel_homework', 'record_homework_notice', 'schedule_homework', 'set_homework_enabled'].includes(tool.name)
      assert.equal(tool.annotations.readOnlyHint, !writes && tool.name !== 'open_token_setup')
      if (writes) {
        assert.equal(tool.annotations.idempotentHint, false)
        assert.equal(tool.annotations.destructiveHint, !['post_discussion_reply', 'send_inbox_message', 'record_homework_notice'].includes(tool.name))
        assert.match(tool.description, /xin phép/)
        assert.match(tool.description, /không tự thử lại/i)
      }
    }
    const instructions = client.getInstructions()
    assert.match(instructions, /search_inbox_recipients/)
    assert.match(instructions, /send_inbox_message[^.]*tên và ID người nhận[^.]*môn học[^.]*tiêu đề[^.]*toàn bộ nội dung[^.]*xin phép/)
    assert.match(instructions, /WRITE_OUTCOME_UNKNOWN/)
    assert.match(instructions, /không tự thử lại/i)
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

    for (const [name, fields, nestedField, nestedFields] of [
      ['list_inbox_conversations', ['scope', 'items', 'has_more', 'next_cursor'], 'items', ['id', 'subject', 'participants', 'workflow_state', 'message_count', 'preview', 'preview_at', 'url']],
      ['get_inbox_conversation', ['id', 'subject', 'participants', 'workflow_state', 'messages', 'has_more', 'next_before_message_id', 'url'], 'messages', ['id', 'author_id', 'created_at', 'body', 'attachment_count']],
    ]) {
      const tool = tools.find((tool) => tool.name === name)
      assert.equal(tool.annotations.readOnlyHint, true)
      assert.equal(tool.outputSchema?.type, 'object')
      assert.equal(tool.outputSchema.additionalProperties, false)
      assert.deepEqual([...tool.outputSchema.required].sort(), fields.sort())
      const nested = tool.outputSchema.properties[nestedField].items
      assert.equal(nested.additionalProperties, false)
      assert.deepEqual([...nested.required].sort(), nestedFields.sort())
    }

    for (const scope of ['inbox', 'sent', 'unread', 'starred', 'archived']) {
      const args = scope === 'inbox' ? {} : { scope, limit: 2 }
      const listed = await client.callTool({ name: 'list_inbox_conversations', arguments: args })
      const baseUrl = 'https://portal.uet.vnu.edu.vn/conversations?'
      assert.deepEqual(listed.structuredContent, {
        scope,
        items: [{
          id: '9007199254740999', subject: 'Trao đổi học tập',
          participants: [{ id: '9007199254740997', name: 'Nguyễn Ánh' }],
          workflow_state: 'unread', message_count: 3,
          preview: scope === 'sent' ? 'Tin đã gửi' : 'Tin gần nhất',
          preview_at: scope === 'sent' ? '2026-12-09T07:00:00.000Z' : '2026-12-09T08:00:00.000Z',
          url: baseUrl + (scope === 'inbox' ? '' : `scope=${scope}&`) + 'id=9007199254740999',
        }], has_more: true, next_cursor: 'inbox/next+page',
      })
      const continued = await client.callTool({
        name: 'list_inbox_conversations', arguments: { ...args, cursor: listed.structuredContent.next_cursor },
      })
      assert.deepEqual(continued.structuredContent, {
        scope, items: [{ id: '702', subject: null, participants: [], workflow_state: null,
          message_count: null, preview: null, preview_at: null,
          url: baseUrl + (scope === 'inbox' ? '' : `scope=${scope}&`) + 'id=702' }],
        has_more: false, next_cursor: null,
      })
    }

    const thread = await client.callTool({ name: 'get_inbox_conversation', arguments: { conversation_id: '9007199254740999', limit: 2 } })
    assert.deepEqual(thread.structuredContent, {
      id: '9007199254740999', subject: 'Trao đổi học tập', participants: [{ id: '501', name: 'Giảng viên' }], workflow_state: 'unread',
      messages: [
        { id: '9007199254740998', author_id: '501', created_at: '2026-12-09T08:00:00.000Z', body: '<p>Tin mới 😀</p>', attachment_count: 1 },
        { id: '92', author_id: '42', created_at: '2026-12-09T07:00:00.000Z', body: 'Tin trước', attachment_count: 0 },
      ], has_more: true, next_before_message_id: '92',
      url: 'https://portal.uet.vnu.edu.vn/conversations?id=9007199254740999',
    })
    const older = await client.callTool({ name: 'get_inbox_conversation', arguments: { conversation_id: '9007199254740999', limit: 2, before_message_id: thread.structuredContent.next_before_message_id } })
    assert.deepEqual(older.structuredContent.messages, [{ id: '91', author_id: null, created_at: null, body: null, attachment_count: 0 }])
    assert.equal(older.structuredContent.has_more, false)
    assert.equal(older.structuredContent.next_before_message_id, null)
    const minimal = await client.callTool({ name: 'get_inbox_conversation', arguments: { conversation_id: 702 } })
    assert.deepEqual(minimal.structuredContent, {
      id: '702', subject: null, participants: [], workflow_state: null, messages: [], has_more: false,
      next_before_message_id: null, url: 'https://portal.uet.vnu.edu.vn/conversations?id=702',
    })
    const archived = await client.callTool({ name: 'get_inbox_conversation', arguments: { conversation_id: '703' } })
    assert.equal(archived.structuredContent.url, 'https://portal.uet.vnu.edu.vn/conversations?scope=archived&id=703')
    const sentOnly = await client.callTool({ name: 'get_inbox_conversation', arguments: { conversation_id: '704' } })
    assert.equal(sentOnly.structuredContent.url, 'https://portal.uet.vnu.edu.vn/conversations?scope=sent&id=704')
    for (const [cursor, code, httpStatus] of [
      ['denied', 'FORBIDDEN', 403],
      ['invalid-shape', 'INVALID_RESPONSE'], ['invalid-id', 'INVALID_RESPONSE'],
      ['wrong-origin', 'INVALID_PAGINATION'], ['wrong-path', 'INVALID_PAGINATION'],
    ]) {
      const failure = await client.callTool({ name: 'list_inbox_conversations', arguments: { cursor } })
      assert.equal(failure.isError, true, cursor)
      const error = JSON.parse(failure.content[0].text)
      assert.equal(error.code, code, cursor)
      assert.equal(error.http_status, httpStatus)
      assert.doesNotMatch(JSON.stringify(failure), /Riêng tư/)
    }
    for (const [arguments_, code] of [
      [{ conversation_id: '703', before_message_id: '999' }, 'INVALID_CURSOR'],
      [{ conversation_id: '7711' }, 'INVALID_RESPONSE'], [{ conversation_id: '7712' }, 'INVALID_RESPONSE'],
      [{ conversation_id: '7403' }, 'FORBIDDEN'],
    ]) {
      const failure = await client.callTool({ name: 'get_inbox_conversation', arguments: arguments_ })
      assert.equal(failure.isError, true)
      assert.equal(JSON.parse(failure.content[0].text).code, code)
    }
    for (const [name, badArguments] of [
      ['list_inbox_conversations', [{ scope: 'all' }, { limit: 0 }, { limit: 51 }, { cursor: '' }, { extra: true }]],
      ['get_inbox_conversation', [{}, { conversation_id: '../9' }, { conversation_id: 0 }, { conversation_id: '703', limit: 21 }, { conversation_id: '703', before_message_id: 'group_9' }, { conversation_id: '703', auto_mark_as_read: true }]],
    ]) {
      for (const arguments_ of badArguments) {
        const failure = await client.callTool({ name, arguments: arguments_ })
        assert.equal(failure.isError, true)
        assert.match(failure.content[0].text, /Input validation error/)
      }
    }

    for (const course_id of ['9007199254740993', undefined]) {
      const recipients = await client.callTool({
        name: 'search_inbox_recipients',
        arguments: { query: '  Nguyễn Ánh 😀  ', ...(course_id ? { course_id } : {}), limit: course_id ? 7 : 2 },
      })
      assert.deepEqual(recipients.structuredContent, {
        items: [
          { id: '9007199254740997', name: 'Nguyễn Ánh 😀', course_roles: course_id ? ['TeacherEnrollment'] : [] },
          { id: '502', name: 'Nguyễn Ánh dự phòng', course_roles: [] },
        ],
        has_more: Boolean(course_id),
      })
    }

    for (const arguments_ of [
      { query: '   ' }, { query: 'Nguyễn', course_id: 'course_9' },
      { query: 'Nguyễn', limit: 0 }, { query: 'Nguyễn', extra: true },
    ]) {
      const invalidSearch = await client.callTool({ name: 'search_inbox_recipients', arguments: arguments_ })
      assert.equal(invalidSearch.isError, true)
      assert.match(invalidSearch.content[0].text, /Input validation error/)
    }

    const inboxText = {
      subject: 'Trao đổi <tuần 1> & góp ý 😀',
      message: '  <b>Chào cô Nguyễn Ánh</b> & "xin phép"\nDòng hai 😀\n  ',
    }
    for (const arguments_ of [
      ...['0', '-1', '../9', 'group_9', 'course_9', '1,2', '1 2'].map((recipient_id) => ({ recipient_id })),
      { recipient_id: ['501', '502'] }, { recipient_id: '501', course_id: 'course_9' },
      { recipient_id: '501', subject: '' }, { recipient_id: '501', subject: '   ' },
      { recipient_id: '501', subject: 'x'.repeat(256) }, { recipient_id: '501', message: '' },
      { recipient_id: '501', message: '\n  ' }, { recipient_id: '501', body: 'không nhận trường lạ' },
    ]) {
      const invalidMessage = await client.callTool({
        name: 'send_inbox_message', arguments: { ...inboxText, ...arguments_ },
      })
      assert.equal(invalidMessage.isError, true)
      assert.match(invalidMessage.content[0].text, /Input validation error/)
    }

    const sentWithCourse = await client.callTool({
      name: 'send_inbox_message',
      arguments: { recipient_id: '501', course_id: '9007199254740993', ...inboxText },
    })
    assert.deepEqual(sentWithCourse.structuredContent, {
      confirmed: true, recipient_id: '501', course_id: '9007199254740993', conversation_id: '9007199254740999',
      url: 'https://portal.uet.vnu.edu.vn/conversations?scope=sent&id=9007199254740999',
    })
    for (const recipient_id of ['5403', '5500', '5501', '5502', '5503', '5504', '5505', '5506', '5507']) {
      const failedSend = await client.callTool({
        name: 'send_inbox_message', arguments: { recipient_id, ...inboxText },
      })
      assert.equal(failedSend.isError, true, recipient_id)
      const failure = JSON.parse(failedSend.content[0].text)
      assert.equal(failure.code, recipient_id === '5403' ? 'WRITE_DENIED' : 'WRITE_OUTCOME_UNKNOWN', recipient_id)
      if (recipient_id === '5403') assert.equal(failure.http_status, 403)
    }
    const sentWithoutCourse = await client.callTool({
      name: 'send_inbox_message', arguments: { recipient_id: 502, ...inboxText },
    })
    assert.deepEqual(sentWithoutCourse.structuredContent, {
      confirmed: true, recipient_id: '502', conversation_id: '9007199254740999',
      url: 'https://portal.uet.vnu.edu.vn/conversations?scope=sent&id=9007199254740999',
    })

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

    const discussionTarget = { course_id: '9007199254740993', topic_id: '9' }
    const rootId = '9007199254740995'
    const firstPage = await client.callTool({
      name: 'list_discussion_entries', arguments: { ...discussionTarget, limit: 1 },
    })
    assert.deepEqual(firstPage.structuredContent, {
      items: [{
        id: rootId, parent_entry_id: null, author_name: 'Giảng viên', message_html: '<p>Câu hỏi tuần 1</p>',
        message_truncated: false, created_at: '2026-12-09T08:00:00Z', updated_at: '2026-12-09T08:00:00Z',
        deleted: false, has_attachment: false,
      }],
      has_more: true, next_cursor: '2',
    })
    const secondPage = await client.callTool({
      name: 'list_discussion_entries', arguments: { ...discussionTarget, limit: 1, cursor: firstPage.structuredContent.next_cursor },
    })
    assert.deepEqual(secondPage.structuredContent, {
      items: [{
        id: '93', parent_entry_id: null, author_name: 'Bạn học', message_html: 'x'.repeat(3000),
        message_truncated: true, created_at: null, updated_at: null, deleted: false, has_attachment: true,
      }],
      has_more: false, next_cursor: null,
    })
    const descendants = await client.callTool({
      name: 'list_discussion_entries', arguments: { ...discussionTarget, root_entry_id: rootId },
    })
    assert.deepEqual(descendants.structuredContent, {
      items: [{
        id: '92', parent_entry_id: rootId, author_name: 'Bạn học', message_html: '<p>Ý kiến ban đầu</p>',
        message_truncated: false, created_at: null, updated_at: null, deleted: false, has_attachment: false,
      }],
      has_more: false, next_cursor: null,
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
    for (const [name, arguments_] of [
      ['list_discussion_entries', { root_entry_id: '../92' }],
      ['list_discussion_entries', { cursor: '' }],
      ['list_discussion_entries', { limit: 0 }],
      ['post_discussion_reply', { parent_entry_id: '../92', message: 'x' }],
      ['update_discussion_entry', { entry_id: '../91', message: 'x' }],
      ['update_discussion_entry', { entry_id: '91', message: '   ' }],
      ['delete_discussion_entry', { entry_id: '0' }],
      ['delete_discussion_entry', { entry_id: '91', message: 'không nhận nội dung' }],
    ]) {
      const invalidEntry = await client.callTool({ name, arguments: { ...discussionTarget, ...arguments_ } })
      assert.equal(invalidEntry.isError, true, name)
      assert.match(invalidEntry.content[0].text, /Input validation error/, name)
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

    const rootEntries = await client.callTool({ name: 'list_discussion_entries', arguments: discussionTarget })
    assert.equal(rootEntries.structuredContent.items.find(({ id }) => id === '90').message_html, 'Ý kiến &amp; góp ý')
    assert.deepEqual(rootEntries.structuredContent.items.find(({ id }) => id === '94'), {
      id: '94', parent_entry_id: null, author_name: null, message_html: null, message_truncated: false,
      created_at: null, updated_at: null, deleted: true, has_attachment: false,
    })

    // Mọi thao tác ghi đi qua MCP và được xác nhận bằng lần đọc trạng thái tiếp theo.
    const nestedReply = await client.callTool({
      name: 'post_discussion_reply',
      arguments: { ...discussionTarget, parent_entry_id: '92', message: '<p>Trả lời lồng</p>' },
    })
    const entryReceipt = {
      confirmed: true, ...discussionTarget, entry_id: '91',
      url: 'https://portal.uet.vnu.edu.vn/courses/9007199254740993/discussion_topics/9',
    }
    assert.deepEqual(nestedReply.structuredContent, { ...entryReceipt, parent_entry_id: '92' })
    const postedReplies = await client.callTool({
      name: 'list_discussion_entries', arguments: { ...discussionTarget, root_entry_id: rootId },
    })
    assert.equal(postedReplies.structuredContent.items.find(({ id }) => id === '91').message_html, '&lt;p&gt;Trả lời lồng&lt;/p&gt;')

    const blockedUpdate = await client.callTool({
      name: 'update_discussion_entry', arguments: { ...discussionTarget, entry_id: '93', message: 'Sửa bài có tệp' },
    })
    assert.equal(blockedUpdate.isError, true)
    assert.equal(JSON.parse(blockedUpdate.content[0].text).code, 'ENTRY_HAS_ATTACHMENT')

    const editedReply = await client.callTool({
      name: 'update_discussion_entry',
      arguments: { ...discussionTarget, entry_id: '91', message: '<b>Đã sửa</b> & "đúng"\nDòng hai' },
    })
    assert.deepEqual(editedReply.structuredContent, entryReceipt)
    const editedReplies = await client.callTool({
      name: 'list_discussion_entries', arguments: { ...discussionTarget, root_entry_id: rootId },
    })
    const editedEntry = editedReplies.structuredContent.items.find(({ id }) => id === '91')
    assert.equal(editedEntry.message_html, '&lt;b&gt;Đã sửa&lt;/b&gt; &amp; &quot;đúng&quot;<br>\nDòng hai')
    assert.equal(editedEntry.parent_entry_id, '92')
    assert.equal(editedEntry.updated_at, '2026-12-09T08:01:00Z')

    for (const [entry_id, code, http_status] of [
      ['96', 'WRITE_DENIED', 403], ['97', 'WRITE_OUTCOME_UNKNOWN', 503],
    ]) {
      const failedDelete = await client.callTool({
        name: 'delete_discussion_entry', arguments: { ...discussionTarget, entry_id },
      })
      assert.equal(failedDelete.isError, true)
      const failure = JSON.parse(failedDelete.content[0].text)
      assert.equal(failure.code, code)
      assert.equal(failure.http_status, http_status)
    }

    const deletedReply = await client.callTool({
      name: 'delete_discussion_entry', arguments: { ...discussionTarget, entry_id: '91' },
    })
    assert.deepEqual(deletedReply.structuredContent, { ...entryReceipt, deleted: true })
    const remainingReplies = await client.callTool({
      name: 'list_discussion_entries', arguments: { ...discussionTarget, root_entry_id: rootId },
    })
    assert.deepEqual(remainingReplies.structuredContent.items.find(({ id }) => id === '91'), {
      id: '91', parent_entry_id: '92', author_name: null, message_html: null, message_truncated: false,
      created_at: null, updated_at: null, deleted: true, has_attachment: false,
    })

    const invalid = await client.callTool({
      name: 'list_assignments', arguments: { course_id: '../accounts' },
    })
    assert.equal(invalid.isError, true)
  } finally {
    await client.close()
  }
})

test('list_courses tìm lớp theo một phần mã lớp và trả rỗng khi không khớp', async () => {
  const client = new Client({ name: 'uet-course-query-test', version: '1.0.0' })
  try {
    await client.connect(await createFixtureTransport())
    const matched = await client.callTool({ name: 'list_courses', arguments: { query: '  int220  ' } })
    assert.notEqual(matched.isError, true)
    assert.deepEqual(matched.structuredContent.items.map(({ id }) => id), ['9007199254740993'])
    const empty = await client.callTool({ name: 'list_courses', arguments: { query: 'Mã lớp không tồn tại' } })
    assert.notEqual(empty.isError, true)
    assert.deepEqual(empty.structuredContent.items, [])
  } finally {
    await client.close()
  }
})

test('list_course_members nhận nhãn vai trò Portal, giữ bộ lọc tìm kiếm và phân trang', async () => {
  const client = new Client({ name: 'uet-role-filters-test', version: '1.0.0' })
  try {
    await client.connect(await createFixtureTransport())
    for (const role of ['supervisor', 'Supervisor', 'read-only', 'Read-Only', 'Teacher', 'TA', 'Student', 'All Roles']) {
      const args = { course_id: '8802', role, query: '  Nguyễn Ánh 😀  ', limit: 1 }
      const first = await client.callTool({ name: 'list_course_members', arguments: args })
      assert.notEqual(first.isError, true, role)
      assert.deepEqual(first.structuredContent.items.map(({ id }) => id), ['901'])
      assert.equal(first.structuredContent.has_more, true)
      assert.equal(first.structuredContent.next_cursor, 'roles/two')
      const second = await client.callTool({
        name: 'list_course_members', arguments: { ...args, cursor: first.structuredContent.next_cursor },
      })
      assert.deepEqual(second.structuredContent, { course_id: '8802', items: [], has_more: false, next_cursor: null })
    }
  } finally {
    await client.close()
  }
})

test('list_course_roles tự đọc hết các trang và đếm duy nhất từng người trong từng vai trò', async () => {
  const client = new Client({ name: 'uet-role-summary-test', version: '1.0.0' })
  const roleLabels = [
    ['student', 'Student'], ['teacher', 'Teacher'], ['supervisor', 'Supervisor'],
    ['read-only', 'Read-Only'], ['ta', 'TA'], ['designer', 'Designer'], ['observer', 'Observer'],
  ]
  const rows = (counts) => roleLabels.map(([role, label]) => ({ role, label, count: counts[role] ?? 0 }))
  try {
    await client.connect(await createFixtureTransport())
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'list_course_roles')
    assert.ok(tool, 'Cần công bố công cụ đếm vai trò lớp')
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.outputSchema.additionalProperties, false)
    assert.deepEqual([...tool.outputSchema.required].sort(), ['course_id', 'total', 'roles', 'unclassified'].sort())
    const summary = await client.callTool({ name: tool.name, arguments: { course_id: '8801' } })
    assert.notEqual(summary.isError, true)
    assert.deepEqual(summary.structuredContent, {
      course_id: '8801', total: 8, unclassified: 2,
      roles: rows({ student: 2, teacher: 1, supervisor: 1, 'read-only': 1, ta: 1, observer: 1 }),
    })
    assert.equal(summary.content[0].text, JSON.stringify(summary.structuredContent))
    assert.doesNotMatch(JSON.stringify(summary), /private-role|SIS-PRIVATE|private-grades|enrollments|Người giám sát|Đa vai trò/)

    const filtered = await client.callTool({ name: tool.name, arguments: { course_id: 8801, query: '  Nguyễn 😀  ' } })
    assert.deepEqual(filtered.structuredContent, {
      course_id: '8801', total: 2, unclassified: 0, roles: rows({ teacher: 1, student: 1 }),
    })
    const empty = await client.callTool({ name: tool.name, arguments: { course_id: '8803' } })
    assert.deepEqual(empty.structuredContent, { course_id: '8803', total: 0, roles: rows({}), unclassified: 0 })
    // Một ký tự được lọc cục bộ, fixture sẽ từ chối nếu gửi search_term xuống Canvas.
    const oneCharacter = await client.callTool({ name: tool.name, arguments: { course_id: '8801', query: 'Đ' } })
    assert.deepEqual(oneCharacter.structuredContent, {
      course_id: '8801', total: 3, unclassified: 0,
      roles: rows({ student: 1, teacher: 1, 'read-only': 1, ta: 1 }),
    })
    const memberArgs = { course_id: '8801', query: 'đ', limit: 50 }
    const members = await client.callTool({ name: 'list_course_members', arguments: memberArgs })
    assert.notEqual(members.isError, true)
    assert.deepEqual(members.structuredContent.items.map(({ id }) => id), ['902', '903'])
    const moreMembers = await client.callTool({
      name: 'list_course_members', arguments: { ...memberArgs, cursor: members.structuredContent.next_cursor },
    })
    assert.notEqual(moreMembers.isError, true)
    assert.deepEqual(moreMembers.structuredContent.items.map(({ id }) => id), ['903', '904'])
    for (const [course_id, code, http_status] of [['8804', 'UNAUTHORIZED', 401], ['8805', 'FORBIDDEN', 403]]) {
      const denied = await client.callTool({ name: tool.name, arguments: { course_id } })
      assert.equal(denied.isError, true)
      const error = JSON.parse(denied.content[0].text)
      assert.equal(error.code, code)
      assert.equal(error.http_status, http_status)
      assert.doesNotMatch(JSON.stringify(denied), /private-auth-error|roles|Người giám sát|private-role/)
    }
    for (const args of [{}, { course_id: '../9' }, { course_id: '8801', query: '  ' }, { course_id: '8801', role: 'teacher' }]) {
      const invalid = await client.callTool({ name: tool.name, arguments: args })
      assert.equal(invalid.isError, true)
      assert.match(invalid.content[0].text, /Input validation error/)
    }
  } finally {
    await client.close()
  }
})

test('list_course_members qua stdio giới hạn dữ liệu, bộ lọc và phân trang', async () => {
  const client = new Client({ name: 'uet-portal-members-test', version: '1.0.0' })
  const transport = await createFixtureTransport()
  const course_id = '9007199254740993'
  const callMembers = (arguments_) => client.callTool({ name: 'list_course_members', arguments: arguments_ })
  try {
    await client.connect(transport)
    const defaults = await callMembers({ course_id })
    assert.deepEqual(defaults.structuredContent, {
      course_id,
      items: [
        { id: '9007199254740997', name: 'Nguyễn Ánh 😀', roles: ['Giảng viên', 'TaEnrollment'] },
        { id: '502', name: 'Bạn học', roles: ['StudentEnrollment'] },
        { id: '503', name: 'Quan sát viên', roles: [] },
      ],
      has_more: false, next_cursor: null,
    })
    assert.doesNotMatch(JSON.stringify(defaults), /private@example|SIS-PRIVATE|private-grades|avatar_url|enrollments/)

    const filters = { course_id, role: 'teacher', query: '  Nguyễn Ánh 😀  ', limit: 1 }
    const first = await callMembers(filters)
    assert.deepEqual(first.structuredContent, {
      course_id, items: [{ id: '9007199254740997', name: 'Nguyễn Ánh 😀', roles: ['Giảng viên'] }],
      has_more: true, next_cursor: 'opaque/two',
    })
    const second = await callMembers({ ...filters, cursor: first.structuredContent.next_cursor })
    assert.deepEqual(second.structuredContent, {
      course_id, items: [], has_more: false, next_cursor: null,
    })
    for (const role of ['student', 'ta', 'observer', 'designer']) {
      const filtered = await callMembers({ course_id: 321, role, limit: 50 })
      assert.deepEqual(filtered.structuredContent, {
        course_id: '321', items: [], has_more: false, next_cursor: null,
      })
    }

    for (const arguments_ of [
      {}, { course_id: '../9' }, { course_id: '0' }, { course_id, extra: true },
      { course_id, role: 'TeacherEnrollment' }, { course_id, query: '   ' },
      { course_id, query: 'x'.repeat(121) }, { course_id, limit: 0 },
      { course_id, limit: 51 }, { course_id, limit: 1.5 },
      { course_id, cursor: '' }, { course_id, cursor: 'x'.repeat(1025) },
    ]) {
      const invalid = await callMembers(arguments_)
      assert.equal(invalid.isError, true)
      assert.match(invalid.content[0].text, /Input validation error/)
    }
    for (const [id, code, http_status] of [
      ['7403', 'FORBIDDEN', 403], ['7711', 'INVALID_RESPONSE'], ['7712', 'INVALID_RESPONSE'],
      ['7713', 'INVALID_PAGINATION'], ['7714', 'INVALID_PAGINATION'],
    ]) {
      const failed = await callMembers({ course_id: id })
      assert.equal(failed.isError, true, id)
      const failure = JSON.parse(failed.content[0].text)
      assert.equal(failure.code, code, id)
      if (http_status) assert.equal(failure.http_status, http_status)
    }
  } finally {
    await client.close()
  }
})

test('list_upcoming_assignments qua stdio lọc bài chưa hoàn thành và đọc tiếp với cửa sổ mặc định', async () => {
  const client = new Client({ name: 'uet-upcoming-test', version: '1.0.0' })
  const transport = await createFixtureTransport()
  try {
    await client.connect(transport)
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'list_upcoming_assignments')
    assert.ok(tool, 'Cần công bố công cụ tổng hợp bài sắp đến hạn')
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.outputSchema?.type, 'object')
    assert.equal(tool.outputSchema.additionalProperties, false)
    assert.deepEqual([...tool.outputSchema.required].sort(), ['start_at', 'end_at', 'items', 'has_more', 'next_cursor'].sort())
    const itemSchema = tool.outputSchema.properties.items.items
    assert.equal(itemSchema.additionalProperties, false)
    assert.deepEqual([...itemSchema.required].sort(), ['id', 'course_id', 'course_name', 'name', 'due_at', 'url'].sort())

    const before = Date.now()
    const first = await client.callTool({ name: tool.name, arguments: {} })
    const after = Date.now()
    assert.notEqual(first.isError, true)
    const { start_at, end_at, next_cursor } = first.structuredContent
    assert.ok(Date.parse(start_at) >= before && Date.parse(start_at) <= after)
    assert.equal(new Date(start_at).toISOString(), start_at)
    assert.equal(new Date(end_at).toISOString(), end_at)
    assert.equal(Date.parse(end_at) - Date.parse(start_at), 7 * 86_400_000)
    const due = (hours) => new Date(Date.parse(start_at) + hours * 3_600_000).toISOString()
    assert.equal(typeof next_cursor, 'string')
    assert.ok(next_cursor.length > 0)
    assert.deepEqual(first.structuredContent, {
      start_at, end_at, items: [
        { id: '81', course_id: '9007199254740993', course_name: 'Cấu trúc dữ liệu', name: 'Bài 81', due_at: due(1), url: 'https://portal.uet.vnu.edu.vn/courses/9007199254740993/assignments/81' },
        { id: '82', course_id: '7', course_name: 'Toán rời rạc', name: 'Bài 82', due_at: due(2), url: 'https://portal.uet.vnu.edu.vn/courses/7/assignments/82' },
      ], has_more: true, next_cursor,
    })
    assert.equal(first.content[0].text, JSON.stringify(first.structuredContent))
    const second = await client.callTool({ name: tool.name, arguments: { cursor: next_cursor } })
    assert.deepEqual(second.structuredContent, {
      start_at, end_at,
      items: [{ id: '83', course_id: '9007199254740993', course_name: null, name: 'Bài 83', due_at: due(3), url: 'https://portal.uet.vnu.edu.vn/courses/9007199254740993/assignments/83' }],
      has_more: false, next_cursor: null,
    })
  } finally {
    await client.close()
  }
})

test('list_upcoming_assignments giữ phạm vi môn và từ chối thay truy vấn khi đọc tiếp', async () => {
  const client = new Client({ name: 'uet-upcoming-course-test', version: '1.0.0' })
  const transport = await createFixtureTransport()
  const name = 'list_upcoming_assignments'
  const query = { course_id: '9007199254740993', days: 3, limit: 2 }
  try {
    await client.connect(transport)
    const first = await client.callTool({ name, arguments: query })
    assert.notEqual(first.isError, true)
    const { start_at, end_at, next_cursor } = first.structuredContent
    assert.equal(Date.parse(end_at) - Date.parse(start_at), 3 * 86_400_000)
    assert.deepEqual(first.structuredContent.items.map(({ id, course_id }) => ({ id, course_id })), [
      { id: '81', course_id: '9007199254740993' },
    ])
    assert.equal(first.structuredContent.has_more, true)
    for (const changed of [{ days: 4 }, { limit: 3 }, { course_id: '7' }]) {
      const result = await client.callTool({ name, arguments: { ...query, cursor: next_cursor, ...changed } })
      assert.equal(result.isError, true, JSON.stringify(changed))
    }
    const second = await client.callTool({ name, arguments: { ...query, cursor: next_cursor } })
    assert.deepEqual(second.structuredContent, {
      start_at, end_at,
      items: [{ id: '83', course_id: '9007199254740993', course_name: null, name: 'Bài 83', due_at: new Date(Date.parse(start_at) + 10_800_000).toISOString(), url: 'https://portal.uet.vnu.edu.vn/courses/9007199254740993/assignments/83' }],
      has_more: false, next_cursor: null,
    })
  } finally {
    await client.close()
  }
})

test('list_upcoming_assignments kiểm tra đầu vào chặt và giữ lỗi giới hạn truy cập', async () => {
  const client = new Client({ name: 'uet-upcoming-errors-test', version: '1.0.0' })
  const transport = await createFixtureTransport()
  const name = 'list_upcoming_assignments'
  try {
    await client.connect(transport)
    for (const arguments_ of [
      { extra: true }, { days: 0 }, { days: 31 }, { days: 1.5 }, { limit: 0 }, { limit: 51 },
      { course_id: '../courses' }, { course_id: '0' }, { course_id: 0 }, { cursor: '' },
    ]) {
      const result = await client.callTool({ name, arguments: arguments_ })
      assert.equal(result.isError, true, JSON.stringify(arguments_))
      assert.match(result.content[0].text, /Input validation error/)
    }
    const invalidCursor = await client.callTool({ name, arguments: { cursor: 'mã tiếp tục không hợp lệ' } })
    assert.equal(invalidCursor.isError, true)
    const rateLimited = await client.callTool({ name, arguments: { course_id: 7429 } })
    assert.equal(rateLimited.isError, true)
    assert.deepEqual(JSON.parse(rateLimited.content[0].text), {
      code: 'RATE_LIMITED', message: 'UET-LMS đang giới hạn số lượt truy cập. Thử lại sau.', http_status: 429,
    })
    assert.equal(rateLimited.structuredContent, undefined)
  } finally {
    await client.close()
  }
})

test('tùy chọn bài tập mặc định tắt, chỉ xem trước sau khi bật và ghi nhận email đúng hạn', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'uet-homework-e2e-'))
  const env = {
    UET_PORTAL_TOKEN: 'test-token', LOCALAPPDATA: directory, APPDATA: directory,
    HOME: directory, USERPROFILE: directory,
  }
  let client
  const connect = async () => {
    client = new Client({ name: 'uet-homework-test', version: '1.0.0' })
    await client.connect(await createFixtureTransport(env))
  }
  const call = (name, args = {}) => client.callTool({ name, arguments: args })
  const target = { course_id: '123', assignment_id: '456' }
  const draft = { ...target, text: '1 + 1 = 2' }
  try {
    await connect()
    assert.deepEqual((await call('get_homework_settings')).structuredContent, { enabled: false, plans: [] })
    for (const [name, args] of [
      ['get_homework', target],
      ['review_homework', target],
      ['check_homework_link', { ...target, url: 'https://example.invalid/not-the-submission' }],
      ['read_homework_pdf', { ...target, file_id: '999999' }],
      ['preview_homework', draft],
      ['record_homework_notice', { ...target, due_at: new Date().toISOString(), gmail_id: '1234567890abcdef' }],
      ['schedule_homework', { ...draft, approval: 'a'.repeat(64) }],
    ]) {
      const result = await call(name, args)
      assert.equal(result.isError, true, name)
      assert.equal(JSON.parse(result.content[0].text).code, 'HOMEWORK_DISABLED', name)
    }
    assert.deepEqual((await call('set_homework_enabled', { enabled: true })).structuredContent, { enabled: true, plans: [] })
    const homework = await call('get_homework', target)
    assert.equal(homework.isError, undefined)
    assert.equal(homework.structuredContent.status, 'unsubmitted')
    assert.equal(homework.structuredContent.kind, 'homework')
    assert.equal(homework.structuredContent.eligible, false)
    const reviewed = await call('review_homework', target)
    assert.equal(reviewed.isError, undefined, JSON.stringify(reviewed))
    assert.equal(reviewed.structuredContent.name, 'BTVN 1')
    assert.equal(reviewed.structuredContent.status, 'unsubmitted')
    assert.equal(reviewed.structuredContent.description_html, '<p>Tính 1 + 1.</p>')
    assert.equal(reviewed.structuredContent.body_html, null)
    assert.deepEqual(reviewed.structuredContent.links, [])
    assert.equal(reviewed.structuredContent.feedback.available, true)
    assert.equal(reviewed.structuredContent.feedback.comments.length, 1)
    assert.equal(reviewed.structuredContent.feedback.comments[0].text, 'Cần giải thích')
    assert.equal(Date.parse(reviewed.structuredContent.feedback.comments[0].created_at), Date.parse('2026-12-21T08:00:00Z'))
    assert.doesNotMatch(JSON.stringify(reviewed), /TÊN TÁC GIẢ RIÊNG TƯ|author_name|private-feedback@example\.invalid/)
    const invalidLink = await call('check_homework_link', { ...target, url: 'https://example.invalid/not-the-submission' })
    assert.equal(invalidLink.isError, true)
    assert.equal(JSON.parse(invalidLink.content[0].text).code, 'LINK_NOT_IN_SUBMISSION')
    const invalidFile = await call('read_homework_pdf', { ...target, file_id: '999999' })
    assert.equal(invalidFile.isError, true)
    assert.equal(JSON.parse(invalidFile.content[0].text).code, 'ATTACHMENT_NOT_FOUND')
    const due_at = homework.structuredContent.due_at
    const wrongDue = new Date(Date.parse(due_at) + 1000).toISOString()
    const wrongNotice = await call('record_homework_notice', { ...target, due_at: wrongDue, gmail_id: '1234567890abcdef' })
    assert.equal(wrongNotice.isError, true)
    assert.equal((await call('preview_homework', draft)).isError, true)
    const notice = await call('record_homework_notice', { ...target, due_at, gmail_id: '1234567890abcdef' })
    assert.deepEqual(notice.structuredContent, { recorded: true })
    const eligible = await call('get_homework', target)
    assert.equal(eligible.structuredContent.eligible, true)
    const preview = await call('preview_homework', draft)
    assert.equal(preview.isError, undefined)
    assert.match(preview.structuredContent.approval, /^[a-f0-9]{64}$/)
    assert.equal(Date.parse(preview.structuredContent.run_at), Date.parse(due_at) - 5 * 60 * 1000)
    const rejected = await call('schedule_homework', { ...draft, approval: 'a'.repeat(64) })
    assert.equal(rejected.isError, true, 'Lời duyệt khác không được đăng ký task Windows')
    assert.deepEqual((await call('get_homework_settings')).structuredContent, { enabled: true, plans: [] })
    assert.deepEqual((await call('set_homework_enabled', { enabled: false })).structuredContent, { enabled: false, plans: [] })
    await client.close()
    client = undefined
    await connect()
    assert.deepEqual((await call('get_homework_settings')).structuredContent, { enabled: false, plans: [] })
    assert.equal((await call('preview_homework', draft)).isError, true)
    assert.equal((await call('cancel_homework', { approval: 'a'.repeat(64) })).isError, true)
  } finally {
    await client?.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
  }
})

test('lưu token từ trang cài đặt và đọc lại bằng MCP trên Windows', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'uet-mcp-setup-test-'))
  const tokenFile = join(directory, 'uet-portal.token')
  const client = new Client({ name: 'uet-portal-setup-test', version: '1.0.0' })
  const transport = await createFixtureTransport({ UET_PORTAL_TOKEN: '', UET_PORTAL_TOKEN_FILE: tokenFile })
  try {
    await client.connect(transport)
    const before = await client.callTool({ name: 'check_connection', arguments: {} })
    assert.equal(JSON.parse(before.content[0].text).code, 'TOKEN_REQUIRED')

    for (let index = 0; index < 2; index += 1) {
      const setup = await client.callTool({ name: 'open_token_setup', arguments: {} })
      assert.ok(setup.structuredContent?.url, 'Cần nhận được liên kết thiết lập trên máy')
      assert.equal(setup.structuredContent.first_setup, index === 0, 'Chỉ đánh dấu lần đầu khi chưa lưu tệp token')
      assert.doesNotMatch(JSON.stringify(setup), /uet-portal\.token/)
      const repeated = await client.callTool({ name: 'open_token_setup', arguments: {} })
      assert.deepEqual(repeated.structuredContent, setup.structuredContent, 'Mở lại trang chưa lưu phải giữ nguyên trạng thái')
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
