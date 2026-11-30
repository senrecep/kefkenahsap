import type { JSXConverters, JSXConvertersFunction } from '@payloadcms/richtext-lexical/react'

import { Picture } from '@/components/ui/Picture'
import { getPathname } from '@/i18n/navigation'
import type { Locale } from '@/i18n/routing'
import type { MediaLike } from '@/lib/media/image'

type Doc = { deletedAt?: string | null; _status?: string | null; slug?: string | null; title?: string | null; name?: string | null }

// Lexical populate reads trashed docs too, and the Local API overrides access, so a pending photo is populated as well (#276).
const liveDoc = (value: unknown): value is Doc => typeof value === 'object' && value !== null && !(value as Doc).deletedAt && (value as Doc)._status !== 'draft'

// shortcut: pages (Hakkımızda, KVKK…) and media have no slug route here; links to them stay plain text until one is needed.
const ROUTES = { categories: '/[category]', projects: '/projeler/[slug]', guides: '/rehber/[slug]', regions: '/bolgeler/[slug]' } as const

/** Localized path of a live doc with a public page, else undefined (the caller renders plain text). */
function docHref(locale: string, relationTo: string, value: unknown): string | undefined {
  const pathname = ROUTES[relationTo as keyof typeof ROUTES]
  if (!pathname || !liveDoc(value) || !value.slug) return undefined
  const params: Record<string, string> = pathname === '/[category]' ? { category: value.slug } : { slug: value.slug }
  return getPathname({ locale: locale as Locale, href: { pathname, params } })
}

// Prose columns stay under ~48rem on desktop and take the full width below.
const SIZES = '(min-width: 768px) 48rem, 100vw'

/**
 * The shared converters every RichText on the site goes through: a photo renders only when approved and not in the
 * trash (CDN srcset, the media's own alt), and internal links / relationships to a missing, trashed or unpublished doc
 * become plain text. `extra` layers page-specific converters on top; its `defaultConverters` are these.
 */
export function siteConverters(locale: string, extra?: JSXConvertersFunction): JSXConvertersFunction {
  return ({ defaultConverters }) => {
    const base: JSXConverters = {
      ...defaultConverters,
      upload: ({ node }) => {
        const media = node.value as unknown
        if (!liveDoc(media) || (media as { status?: string }).status !== 'approved') return null
        if (!(media as { mimeType?: string }).mimeType?.startsWith('image/')) return null
        // Alt comes from the media doc only: the node-level alt is free text, not the approved alt (#276).
        return <Picture media={media as MediaLike} sizes={SIZES} className="my-6" imgClassName="object-contain" />
      },
      link: (args) => {
        const fields = args.node.fields as { linkType?: string; newTab?: boolean; doc?: { relationTo: string; value: unknown } | null }
        const children = args.nodesToJSX({ nodes: args.node.children })
        if (fields.linkType !== 'internal') {
          const fallback = defaultConverters.link
          return typeof fallback === 'function' ? fallback(args) : children
        }
        const href = fields.doc && docHref(locale, fields.doc.relationTo, fields.doc.value)
        if (!href) return <span>{children}</span>
        return fields.newTab ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <a href={href}>{children}</a>
      },
      relationship: ({ node }) => {
        const { relationTo, value } = node as unknown as { relationTo: string; value: unknown }
        if (!liveDoc(value)) return null
        const label = value.title ?? value.name
        if (!label) return null
        const href = docHref(locale, relationTo, value)
        return <p>{href ? <a href={href}>{label}</a> : label}</p>
      },
    }
    return extra ? extra({ defaultConverters: base as Parameters<JSXConvertersFunction>[0]['defaultConverters'] }) : base
  }
}
