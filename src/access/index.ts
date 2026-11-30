import type { Access, Condition, FieldAccess, Where } from 'payload'

type Role = 'admin' | 'editor'
export const roleOf = (user: unknown): Role | undefined => (user as { role?: Role } | null)?.role

export const isAdmin: Access = ({ req }) => roleOf(req.user) === 'admin'
export const isAdminField: FieldAccess = ({ req }) => roleOf(req.user) === 'admin'
export const isStaff: Access = ({ req }) => Boolean(roleOf(req.user))

/** Staff see everything; the public only sees published (drafts-enabled) documents. */
export const publishedOrStaff: Access = ({ req }) =>
  roleOf(req.user) ? true : ({ _status: { equals: 'published' } } satisfies Where)

/** Staff see everything; the public only sees approved media that is not in the trash (REST passes ?trash=true through, #277). */
// A fresh object per call: Payload may mutate the where it gets back.
const publicMedia = (): Where => ({ and: [{ status: { equals: 'approved' } }, { deletedAt: { exists: false } }] })
export const approvedOrStaff: Access = ({ req }) => (roleOf(req.user) ? true : publicMedia())

export const adminOrSelf: Access = ({ req }) =>
  roleOf(req.user) === 'admin' ? true : req.user ? ({ id: { equals: req.user.id } } satisfies Where) : false

/** `admin.hidden` for collections/globals only admins should see in the nav. Hides the UI only; access control is unchanged. */
export const hiddenFromEditor = ({ user }: { user?: unknown }) => roleOf(user) !== 'admin'

/** #293: `admin.condition` for advanced fields. Editors don't see them; the admin and server jobs (no user) do. */
export const notForEditor: Condition = (_data, _siblingData, { user }) => roleOf(user) !== 'editor'

/** For a field with `validate`: Payload skips validation while a condition is false, so the field shows itself (and its error) to an editor whenever its value fails. */
export const notForEditorUnlessInvalid =
  (name: string, validate: (value: unknown) => true | string): Condition =>
  (data, siblingData, ctx) =>
    notForEditor(data, siblingData, ctx) || validate((siblingData as Record<string, unknown> | undefined)?.[name]) !== true
