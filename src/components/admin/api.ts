/** Shown when fetch itself fails (no response at all). */
export const NETWORK_ERROR = 'Bağlantı kurulamadı. İnternetinizi kontrol edip tekrar deneyin.'

/** fetch + Payload error unwrapping; throws an Error with a Turkish, user-facing message. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { credentials: 'include', ...init })
  } catch {
    throw new Error(NETWORK_ERROR)
  }
  const body = await res.json().catch(() => ({}))
  // Payload errors, then our endpoints' `{ message }` (replace-hero's 409 on a pending homepage draft).
  if (!res.ok) throw new Error(body?.errors?.[0]?.message || body?.error || body?.message || 'İşlem tamamlanamadı. Tekrar deneyin.')
  return body as T
}
