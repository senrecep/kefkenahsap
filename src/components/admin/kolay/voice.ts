/** #294: pure parts of the voice input button (surface brief §6): feature detect, transcript merge, error copy. */

/** The slice of a SpeechRecognitionResult we read; DOM lib has no Web Speech types, and no @types package is added. */
export type SpeechResultLike = { readonly isFinal: boolean; readonly 0: { readonly transcript: string } }

export function speechRecognitionCtor<T>(win: { SpeechRecognition?: T; webkitSpeechRecognition?: T }): T | undefined {
  return win.SpeechRecognition ?? win.webkitSpeechRecognition
}

/**
 * The box text while dictating: what was there before the mic started, then every final result, then the current
 * interim. Rebuilt from the whole result list on each event, so a new interim replaces the old one (Android Chrome
 * re-sends earlier results in continuous mode).
 */
export function mergeTranscript(base: string, results: ArrayLike<SpeechResultLike>): string {
  const list = Array.from(results)
  const spoken = [...list.filter((x) => x.isFinal), ...list.filter((x) => !x.isFinal)]
    .map((x) => x[0].transcript.trim())
    .filter(Boolean)
    .join(' ')
  if (!spoken) return base
  const head = base.trimEnd()
  return head ? `${head} ${spoken}` : spoken
}

const messages: Record<string, string | undefined> = {
  'not-allowed': 'Mikrofon izni verilmedi. Adres çubuğunun başındaki simgeye dokunup mikrofona izin verin.',
  'service-not-allowed': 'Mikrofon izni verilmedi. Adres çubuğunun başındaki simgeye dokunup mikrofona izin verin.',
  'audio-capture': 'Mikrofon bulunamadı. Mikrofonun takılı olduğunu kontrol edip tekrar dokunun.',
  network: 'Sesle yazma için internet gerekiyor. Bağlantınızı kontrol edip tekrar dokunun.',
}

/** Plain Turkish for a SpeechRecognitionErrorEvent.error; silence and a stop say nothing. */
export function micErrorMessage(error: string): string | undefined {
  if (error === 'no-speech' || error === 'aborted') return undefined
  return messages[error] ?? 'Sesle yazma şu an çalışmıyor. Klavyedeki mikrofonu kullanabilirsiniz.'
}
