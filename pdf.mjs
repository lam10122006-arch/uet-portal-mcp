import { CanvasError } from './canvas.mjs'

const MAX_PAGE_TEXT = 8000
const MAX_PAGE_EDGE = 1600

export async function renderPdfPage(bytes, pageNumber) {
  const { PDFiumLibrary } = await import('@hyzyla/pdfium/inline')
  const { PNG } = await import('pngjs')
  const library = await PDFiumLibrary.init({ disableBase64Warning: true })
  let document
  try {
    document = await library.loadDocument(bytes)
    const total = document.getPageCount()
    if (pageNumber > total) {
      throw new CanvasError('PAGE_OUT_OF_RANGE', `PDF có ${total} trang. Chọn page trong phạm vi này.`)
    }
    const page = document.getPage(pageNumber - 1)
    const { originalWidth, originalHeight } = page.getOriginalSize()
    if (![originalWidth, originalHeight].every(value => Number.isFinite(value) && value > 0)) {
      throw new CanvasError('INVALID_PDF', 'Kích thước trang PDF không hợp lệ.')
    }

    // Giới hạn kích thước trước khi cấp bộ nhớ, kể cả khi trang PDF rất lớn.
    const longEdge = Math.max(originalWidth, originalHeight)
    async function render(edge) {
      const width = Math.max(1, Math.round(originalWidth / longEdge * edge))
      const height = Math.max(1, Math.round(originalHeight / longEdge * edge))
      const { data } = await page.render({ width, height })
      const png = PNG.sync.write({ width, height, data }, { colorType: 2 })
      return { width, height, png }
    }
    let image = await render(MAX_PAGE_EDGE)
    // Ảnh scan nhiều chi tiết có thể quá lớn khi chuyển sang Base64 qua MCP.
    if (image.png.length > 3 * 1024 * 1024) image = await render(960)
    return { ...image, total_pages: total, page: pageNumber, next_page: pageNumber < total ? pageNumber + 1 : null }
  } catch (error) {
    if (error instanceof CanvasError) throw error
    if (error?.message === 'Password required or incorrect password') {
      throw new CanvasError('PDF_PASSWORD_REQUIRED', 'PDF cần mật khẩu. Mở tệp trên UET-LMS để đọc.')
    }
    throw new CanvasError('INVALID_PDF', 'Không dựng được ảnh trang PDF.')
  } finally {
    // PDFium đóng mọi trang đang mở khi giải phóng tài liệu.
    document?.destroy()
    library.destroy()
  }
}

export async function readPdfPages(bytes, startPage, maxPages, { includeLinks = false } = {}) {
  const { getDocument } = await import('unpdf/pdfjs')
  const task = getDocument({
    data: Uint8Array.from(bytes),
    enableXfa: false,
    isEvalSupported: false,
    useWorkerFetch: false,
    useWasm: false,
    verbosity: 0,
  })
  try {
    const document = await task.promise
    if (startPage > document.numPages) {
      throw new CanvasError('PAGE_OUT_OF_RANGE', `PDF có ${document.numPages} trang. Chọn start_page trong phạm vi này.`)
    }
    const lastPage = Math.min(document.numPages, startPage + maxPages - 1)
    const pages = []
    for (let number = startPage; number <= lastPage; number++) {
      const page = await document.getPage(number)
      const content = await page.getTextContent()
      let text = ''
      for (const item of content.items) {
        if (!('str' in item)) continue
        text += item.str + (item.hasEOL ? '\n' : ' ')
        if (text.trimEnd().length > MAX_PAGE_TEXT) break
      }
      text = text.trim()
      const result = { page: number, text: text.slice(0, MAX_PAGE_TEXT), truncated: text.length > MAX_PAGE_TEXT }
      if (includeLinks) {
        const links = new Set()
        let linksTruncated = false
        // Chỉ đọc liên kết từ annotation, không mở hay tải đích URL.
        for (const annotation of await page.getAnnotations({ intent: 'display' })) {
          if (annotation.subtype !== 'Link' || typeof annotation.url !== 'string' || annotation.url.length > 10000) continue
          const url = URL.parse(annotation.url)
          if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue
          if (links.has(url.href)) continue
          if (links.size >= 50) { linksTruncated = true; break }
          links.add(url.href)
        }
        result.links = [...links]
        result.links_truncated = linksTruncated
      }
      pages.push(result)
      page.cleanup()
    }
    return {
      total_pages: document.numPages,
      pages,
      next_page: lastPage < document.numPages ? lastPage + 1 : null,
    }
  } catch (error) {
    if (error instanceof CanvasError) throw error
    if (error?.name === 'PasswordException') {
      throw new CanvasError('PDF_PASSWORD_REQUIRED', 'PDF cần mật khẩu. Mở tệp trên UET-LMS để đọc.')
    }
    throw new CanvasError('INVALID_PDF', 'Không trích được văn bản từ tệp PDF.')
  } finally {
    await task.destroy()
  }
}
