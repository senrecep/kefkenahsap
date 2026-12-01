// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

import type { TrashRow } from '@/lib/trash/center'
import { TrashClient } from './TrashClient'

const api = vi.fn()
vi.mock('./api', () => ({ api: (...a: unknown[]) => api(...a) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false
  }
})
afterEach(() => {
  cleanup()
  api.mockReset()
})

const row = (collection: TrashRow['collection'], id: number, title: string): TrashRow => ({ collection, id, kind: collection, title, deletedAt: '2026-11-30T00:00:00Z', left: '6 gün sonra silinecek' })
const rows = [row('projects', 1, 'Proje A'), row('tags', 2, 'Etiket B')]

it('Çöpü boşalt does not promise a count: the server deletes whatever is in the trash at that moment (#292)', () => {
  render(<TrashClient rows={rows} failed={false} isAdmin />)
  fireEvent.click(screen.getByRole('button', { name: 'Çöpü boşalt' }))
  expect(screen.getByText('Çöp kutusundaki her şey kalıcı olarak silinir. Bu işlem geri alınamaz.')).toBeTruthy()
})

it('restores only the selected rows the current filter shows (#292)', () => {
  render(<TrashClient rows={rows} failed={false} isAdmin={false} />)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seç: Proje A' }))
  fireEvent.click(screen.getByRole('button', { name: /^Proje\d/ }))
  expect(screen.getByRole('button', { name: 'Seçilenleri geri yükle (1)' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /^Etiket\d/ }))
  expect(screen.getByRole('button', { name: 'Seçilenleri geri yükle (0)' })).toHaveProperty('disabled', true)
})
