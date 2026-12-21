import { CanvasError } from './canvas.mjs'

const MAX_PAGE_TEXT = 8000

export async function readPdfPages(bytes, startPage, maxPages) {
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
      pages.push({ page: number, text: text.slice(0, MAX_PAGE_TEXT), truncated: text.length > MAX_PAGE_TEXT })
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
