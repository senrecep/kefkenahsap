import { describe, expect, it } from 'vitest'

import { draftRefCall, undoCall } from './undo'
import { canUndo } from './undoable'

const done = (tool: string, args: unknown, targets: { id: number; ok: boolean }[], status = 'executed') => ({ user: 7, status, tool, args, result: { targets } })

describe('undoCall (#384, decision 104): "Geri al" is built from the stored row, never from the client', () => {
  it('trash ↔ restore, only the targets that were done', () => {
    expect(undoCall(done('trashDocs', { collection: 'media', ids: [1, 2, 3] }, [{ id: 1, ok: true }, { id: 2, ok: false }, { id: 3, ok: true }], 'failed'), 7)).toEqual({
      ok: true,
      value: { kind: 'call', tool: 'restoreFromTrash', args: { collection: 'media', ids: [1, 3] } },
    })
    const r = undoCall(done('restoreFromTrash', { collection: 'guides', ids: [5] }, [{ id: 5, ok: true }]), 7)
    expect(r.ok && r.value).toEqual({ kind: 'call', tool: 'trashDocs', args: { collection: 'guides', ids: [5] } })
  })

  it('a publish is undone by unpublishing', () => {
    const r = undoCall(done('publish', { collection: 'projects', ids: [9], locale: 'tr' }, [{ id: 9, ok: true }]), 7)
    expect(r.ok && r.value).toEqual({ kind: 'call', tool: 'unpublish', args: { collection: 'projects', ids: [9] } })
  })

  it('a guide or project draft points to its run (the draft goes to the trash)', () => {
    const r = undoCall({ user: { id: 7 }, status: 'executed', tool: 'createGuideDraft', args: {}, result: { runId: 42, status: 'queued' } }, 7)
    expect(r.ok && r.value).toEqual({ kind: 'run', runId: 42 })
  })

  it("another user's row is refused", () => {
    const r = undoCall(done('trashDocs', { collection: 'media', ids: [1] }, [{ id: 1, ok: true }]), 8)
    expect(!r.ok && r.errors[0]!.code).toBe('Agent.NotYours')
  })

  it('only a finished row with something done can be undone', () => {
    for (const status of ['pending', 'rejected', 'expired']) {
      const r = undoCall(done('trashDocs', { collection: 'media', ids: [1] }, [{ id: 1, ok: true }], status), 7)
      expect(!r.ok && r.errors[0]!.code).toBe('Agent.NotExecuted')
    }
    const none = undoCall(done('trashDocs', { collection: 'media', ids: [1] }, [{ id: 1, ok: false }], 'failed'), 7)
    expect(!none.ok && none.errors[0]!.code).toBe('Agent.NotExecuted')
  })

  it('actions with no stored previous state are not undoable', () => {
    for (const tool of ['unpublish', 'approveMedia', 'setCategory', 'addTags', 'updateMediaFields', 'createTag', 'draftCategoryText', 'updateFields']) {
      const r = undoCall(done(tool, { ids: [1] }, [{ id: 1, ok: true }]), 7)
      expect(!r.ok && r.errors[0]!.code, tool).toBe('Agent.NotUndoable')
      expect(canUndo(tool), tool).toBe(false)
    }
    for (const tool of ['trashDocs', 'restoreFromTrash', 'publish', 'createGuideDraft', 'createProjectDraft']) expect(canUndo(tool), tool).toBe(true)
  })
})

describe('draftRefCall: the run\'s "koleksiyon:id"', () => {
  it('becomes a trash card for that draft', () => {
    const r = draftRefCall('guides:12')
    expect(r.ok && r.value).toEqual({ kind: 'call', tool: 'trashDocs', args: { collection: 'guides', ids: [12] } })
  })

  it('a run that has not written its draft yet cannot be undone', () => {
    for (const ref of [null, undefined, '', 'guides:', 'users:3']) {
      const r = draftRefCall(ref)
      expect(!r.ok && r.errors[0]!.code, String(ref)).toBe('Agent.DraftNotReady')
    }
  })
})
