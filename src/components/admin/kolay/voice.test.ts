import { describe, expect, it } from 'vitest'

import { mergeTranscript, micErrorMessage, speechRecognitionCtor } from './voice'

const r = (transcript: string, isFinal: boolean) => ({ isFinal, 0: { transcript } })

describe('speechRecognitionCtor', () => {
  it('is undefined when the browser has no Web Speech API', () => {
    expect(speechRecognitionCtor({})).toBeUndefined()
  })

  it('takes the standard constructor, then the webkit one', () => {
    class Std {}
    class Webkit {}
    expect(speechRecognitionCtor({ SpeechRecognition: Std, webkitSpeechRecognition: Webkit })).toBe(Std)
    expect(speechRecognitionCtor({ webkitSpeechRecognition: Webkit })).toBe(Webkit)
  })
})

describe('mergeTranscript', () => {
  it('writes the interim words into an empty box', () => {
    expect(mergeTranscript('', [r('teras', false)])).toBe('teras')
  })

  it('puts finals first, then the current interim, after the text that was already there', () => {
    expect(mergeTranscript('Bebek’te bir iş.', [r('İroko deck', true), r(' yaptık', false)])).toBe('Bebek’te bir iş. İroko deck yaptık')
  })

  it('never doubles the space when the box ends with one', () => {
    expect(mergeTranscript('Merhaba ', [r(' dünya', true)])).toBe('Merhaba dünya')
  })

  it('replaces the interim with the next one instead of appending it (whole list rebuilt each event)', () => {
    const first = mergeTranscript('', [r('kame', false)])
    const next = mergeTranscript('', [r('kamelya', false)])
    expect(first).toBe('kame')
    expect(next).toBe('kamelya')
  })

  it('keeps the box as it was while nothing was heard', () => {
    expect(mergeTranscript('Pergole', [])).toBe('Pergole')
    expect(mergeTranscript('Pergole', [r('  ', false)])).toBe('Pergole')
  })
})

describe('micErrorMessage', () => {
  it('tells the editor how to allow the microphone when permission is refused', () => {
    const text = 'Mikrofon izni verilmedi. Adres çubuğundaki kilit simgesine dokunup mikrofona izin verin.'
    expect(micErrorMessage('not-allowed')).toBe(text)
    expect(micErrorMessage('service-not-allowed')).toBe(text)
  })

  it('stays quiet for silence and for a stop', () => {
    expect(micErrorMessage('no-speech')).toBeUndefined()
    expect(micErrorMessage('aborted')).toBeUndefined()
  })

  it('names a missing microphone and a lost connection, and has a plain fallback', () => {
    expect(micErrorMessage('audio-capture')).toBe('Mikrofon bulunamadı. Mikrofonun takılı olduğunu kontrol edip tekrar dokunun.')
    expect(micErrorMessage('network')).toBe('Sesle yazma için internet gerekiyor. Bağlantınızı kontrol edip tekrar dokunun.')
    expect(micErrorMessage('language-not-supported')).toBe('Sesle yazma şu an çalışmıyor. Klavyedeki mikrofonu kullanabilirsiniz.')
  })
})
