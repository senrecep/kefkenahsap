// Spike #304: prints when each chunk of a streaming response arrives, plus the headers that matter for buffering.
// Run: bun scripts/spike/agent-stream-timing.ts <url> [gzip]   (the second argument sends Accept-Encoding like a browser)
export {}
const [url, gzip] = process.argv.slice(2)
if (!url) throw new Error('usage: agent-stream-timing.ts <url> [gzip]')

const t0 = performance.now()
const res = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(gzip ? { 'accept-encoding': 'gzip, deflate, br' } : {}) },
  body: JSON.stringify({ messages: [] }),
  decompress: false, // Bun: keep the raw body so a compressed stream shows up as compressed chunks
} as RequestInit)
const pick = ['content-type', 'content-encoding', 'x-vercel-ai-ui-message-stream', 'x-accel-buffering', 'cache-control', 'transfer-encoding']
console.log('status', res.status, Object.fromEntries(pick.map((h) => [h, res.headers.get(h)])))
const reader = res.body!.getReader()
const decoder = new TextDecoder()
for (;;) {
  const { done, value } = await reader.read()
  if (done) break
  const text = res.headers.get('content-encoding') ? `<${value.byteLength} compressed bytes>` : decoder.decode(value).trim().replace(/\n+/g, ' | ')
  console.log(`+${((performance.now() - t0) / 1000).toFixed(2)}s`, text.slice(0, 140))
}
