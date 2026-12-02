'use client'

import {
  ConfirmationModal,
  FormSubmit,
  PublishButton,
  useAuth,
  useConfig,
  useDocumentInfo,
  useForm,
  useFormModified,
  useLocale,
  useModal,
  useTranslation,
} from '@payloadcms/ui'

import { useId } from 'react'

import { roleOf } from '@/access'
import { localeName } from '@/i18n/localeNames'
import { PUBLISH_COLLECTIONS } from '@/lib/publish/collections'
import './kolay/confirm.css'

/**
 * One publish request: `query` picks the language(s). Hidden without publish permission. With `confirm`, the press opens
 * the confirmation card first and only "Evet, yayınla" publishes (#297, surface brief Signature).
 */
function PublishSubmit({ query, label, confirm }: { query: string; label: string; confirm?: { language: string } }) {
  const {
    collectionSlug,
    globalSlug,
    id,
    hasPublishPermission,
    hasPublishedDoc,
    unpublishedVersionCount,
    setHasPublishedDoc,
    setUnpublishedVersionCount,
    setMostRecentVersionIsAutosaved,
    title,
  } = useDocumentInfo()
  const { openModal } = useModal()
  // One card per button: an edit view inside a document drawer renders a second PublishSubmit.
  const slug = `kp-publish-confirm-${useId()}`
  const { submit } = useForm()
  const modified = useFormModified()
  const { config } = useConfig()

  if (!hasPublishPermission) return null
  const canPublish = modified || unpublishedVersionCount > 0 || !hasPublishedDoc
  // #380 (decision 98): a saved record of a drafts collection publishes through publishDoc (src/endpoints/publish.ts); a
  // global, or a record not created yet (publishDoc only updates), keeps Payload's REST call.
  const viaPublishDoc = Boolean(id && collectionSlug && (PUBLISH_COLLECTIONS as readonly string[]).includes(collectionSlug))
  const path = globalSlug ? `/globals/${globalSlug}` : `/${collectionSlug}${id ? `/${id}` : ''}${viaPublishDoc ? '/publish' : ''}`

  async function publish() {
    const result = await submit({ action: `${config.routes.api}${path}?depth=0&${query}`, overrides: { _status: 'published' }, ...(viaPublishDoc ? { method: 'PATCH' } : {}) })
    if (result) {
      setUnpublishedVersionCount(0)
      setMostRecentVersionIsAutosaved(false)
      setHasPublishedDoc(true)
    }
  }

  return (
    <>
      <FormSubmit buttonId="action-save" disabled={!canPublish} onClick={confirm ? () => openModal(slug) : publish} size="medium" type="button">
        {label}
      </FormSubmit>
      {confirm && (
        <ConfirmationModal
          modalSlug={slug}
          className="kp-confirm"
          heading="Yayınlansın mı?"
          body={<p>{title ? `«${title}» ${confirm.language} olarak sitede yayınlanacak.` : `Bu kayıt ${confirm.language} olarak sitede yayınlanacak.`} Sitede herkes görecek.</p>}
          confirmLabel="Evet, yayınla"
          confirmingLabel="Yayınlanıyor…"
          cancelLabel="Vazgeç"
          onConfirm={publish}
        />
      )}
    </>
  )
}

/**
 * Homepage publish button (#158): always every language. Sections are shared rows with per-language text, and Payload's
 * one-language publish merges rows by position (the Homepage hook strips it anyway); this button says what really happens.
 * Admin only (#265): publishing every language is refused for an editor.
 */
export function PublishAllButton() {
  const { user } = useAuth()
  const { code } = useLocale()
  if (roleOf(user) !== 'admin') return null
  return <PublishSubmit query={`locale=${code}`} label="Tüm dilleri yayınla" />
}

/**
 * #265 (decisions 72, 86): the admin keeps Payload's button (active language, "Tüm dilleri yayınla" in its menu). The
 * editor publishes only the default language: one plain button there, none on another language's tab, where he can
 * still save a draft. The server enforces the same rule (src/access/publish.ts). #297: the editor's press asks first.
 */
export function LocalePublishButton() {
  const { user } = useAuth()
  const { code } = useLocale()
  const { config } = useConfig()
  const { t } = useTranslation()
  if (roleOf(user) === 'admin') return <PublishButton />
  if (!config.localization || code !== config.localization.defaultLocale) return null
  // Same words as Payload's button ("Yayınla: TR"); locale labels are the upper-case codes (payload.config localization).
  return <PublishSubmit confirm={{ language: localeName(code) }} query={`locale=${code}&publishSpecificLocale=${code}`} label={t('version:publishIn', { locale: code.toUpperCase() })} />
}
