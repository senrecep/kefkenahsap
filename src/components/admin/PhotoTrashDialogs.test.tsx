// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

import { DeleteDialog } from './PhotoTrashDialogs'

beforeAll(() => {
  // jsdom has no modal dialog API.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false
  }
})
afterEach(cleanup)

it('cannot be closed while the hero swap and trash are running (#286)', async () => {
  let finishSwap!: () => void
  const api = vi.fn(async (path: string) => {
    if (path.endsWith('/where-used')) return { uses: [], hero: true }
    if (path.endsWith('/replace-hero')) return new Promise<void>((r) => (finishSwap = r))
    return { docs: [{ id: 2, title: 'Yeni' }] }
  }) as never
  const onClose = vi.fn()
  const onTrash = vi.fn(async () => {})
  render(
    <DeleteDialog
      api={api}
      photos={[{ id: 1, name: 'Eski', thumb: '' }]}
      onTrash={onTrash}
      onClose={onClose}
    />,
  )
  fireEvent.click(await screen.findByRole('radio', { name: 'Yeni' }))
  fireEvent.click(screen.getByRole('button', { name: 'Evet, çöpe at' }))

  const cancel = screen.getByRole('button', { name: 'Vazgeç' })
  expect(cancel).toHaveProperty('disabled', true)
  fireEvent(document.querySelector('dialog')!, new Event('cancel', { cancelable: true }))
  expect(onClose).not.toHaveBeenCalled()

  await act(async () => finishSwap())
  expect(onTrash).toHaveBeenCalledWith([1])
})
