/* #289: the route guard for Payload's media screens. Next prefers this route over the generated `admin/[[...segments]]`
   page, so every /admin/collections/media URL passes here first. Payload's own drawers (the photo picker in the project
   and guide forms) render through server functions, not this URL, and keep working for the editor. */
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getPayload } from 'payload'
import { Maybe } from 'tsentials/maybe'

import config from '@payload-config'
import { RootPage, generatePageMetadata } from '@payloadcms/next/views'
import { roleOf } from '@/access'
import { editorMediaRedirect } from '@/lib/admin/mediaRoute'
import { importMap } from '../../../importMap'

type Args = {
  params: Promise<{ rest?: string[] }>
  searchParams: Promise<{ [key: string]: string | string[] }>
}

const payloadParams = async (params: Args['params']) => ({ segments: ['collections', 'media', ...((await params).rest ?? [])] })

export const generateMetadata = ({ params, searchParams }: Args): Promise<Metadata> =>
  generatePageMetadata({ config, params: payloadParams(params), searchParams })

const Page = async ({ params, searchParams }: Args) => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  const to = editorMediaRedirect(roleOf(user), (await params).rest ?? [], payload.config.routes.admin)
  if (to.hasValue) redirect(to.value)
  return RootPage({ config, params: payloadParams(params), searchParams, importMap })
}

export default Page
