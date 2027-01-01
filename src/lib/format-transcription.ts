interface Segment {
  id: number
  start: number
  end: number
  text: string
}

function clampNonNegative(seconds: number): number {
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0
}

function formatTimestamp(seconds: number): string {
  const safeSeconds = clampNonNegative(seconds)
  const totalMs = Math.round(safeSeconds * 1000)
  const hours = Math.floor(totalMs / 3600000)
  const minutes = Math.floor((totalMs % 3600000) / 60000)
  const secs = Math.floor((totalMs % 60000) / 1000)
  const ms = totalMs % 1000

  return `${hours.toString().padStart(2, "0")}:${minutes
    .toString()
    .padStart(2, "0")}:${secs.toString().padStart(2, "0")},${ms
    .toString()
    .padStart(3, "0")}`
}

function sanitizeCueText(text: string): string {
  const safeText = typeof text === "string" ? text : ""
  return safeText
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]*\n+/g, "\n")
    .trim()
}

function sanitizeVttCueText(text: string): string {
  return sanitizeCueText(text).replace(/-->/g, "--&gt;")
}

export function generateSRT(segments: Segment[]): string {
  return segments
    .map((segment, index) => {
      const start = clampNonNegative(segment.start)
      const end = Math.max(start, clampNonNegative(segment.end))
      return `${index + 1}
${formatTimestamp(start)} --> ${formatTimestamp(end)}
${sanitizeCueText(segment.text)}
`
    })
    .join("\n")
}

export function generateVTT(segments: Segment[]): string {
  return `WEBVTT

${segments
  .map((segment) => {
    const start = clampNonNegative(segment.start)
    const end = Math.max(start, clampNonNegative(segment.end))
    return `${formatTimestamp(start).replace(",", ".")} --> ${formatTimestamp(end).replace(",", ".")}
${sanitizeVttCueText(segment.text)}
`
  })
  .join("\n")}`
}