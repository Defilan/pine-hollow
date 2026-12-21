// Incremental Server-Sent Events parser for OpenAI-compatible chat streams.
// Handles chunks that split a line, CRLF endings, comments/keepalives and
// multi-line `data:` events.

export interface SseParser {
  push(chunk: string): string[]
  flush(): string[]
}

export function createSseParser(): SseParser {
  let buffer = ''
  let dataLines: string[] = []

  const dispatch = (out: string[]): void => {
    if (dataLines.length > 0) {
      out.push(dataLines.join('\n'))
      dataLines = []
    }
  }

  const processLine = (line: string, out: string[]): void => {
    if (line === '') {
      dispatch(out)
      return
    }
    if (line.startsWith(':')) return
    const idx = line.indexOf(':')
    const field = idx === -1 ? line : line.slice(0, idx)
    let value = idx === -1 ? '' : line.slice(idx + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') dataLines.push(value)
  }

  return {
    push(chunk: string): string[] {
      buffer += chunk
      const out: string[] = []
      let nl = buffer.indexOf('\n')
      while (nl !== -1) {
        let line = buffer.slice(0, nl)
        buffer = buffer.slice(nl + 1)
        if (line.endsWith('\r')) line = line.slice(0, -1)
        processLine(line, out)
        nl = buffer.indexOf('\n')
      }
      return out
    },
    flush(): string[] {
      const out: string[] = []
      if (buffer.length > 0) {
        processLine(buffer.replace(/\r$/, ''), out)
        buffer = ''
      }
      dispatch(out)
      return out
    },
  }
}
