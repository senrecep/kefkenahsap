import { postgresAdapter } from '@payloadcms/db-postgres'
import { FixedToolbarFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import { SystemDateTimeProvider } from 'tsentials/time'
import sharp from 'sharp'

import { Users } from './collections/Users'
import { Media } from './collections/Media'
import { Categories } from './collections/Categories'
import { Tags } from './collections/Tags'
import { Projects } from './collections/Projects'
import { References } from './collections/References'
import { Pages } from './collections/Pages'
import { Guides } from './collections/Guides'
import { Regions } from './collections/Regions'
import { Leads } from './collections/Leads'
import { LeadPhotos } from './collections/LeadPhotos'
import { EmailTemplates } from './collections/EmailTemplates'
import { OutgoingEmails } from './collections/OutgoingEmails'
import { purgeExpiredLeads } from './jobs/purgeExpiredLeads'
import { purgeTrash } from './jobs/purgeTrash'
import { purgeAgentActions } from './jobs/purgeAgentActions'
import { purgeAgentConversations } from './jobs/purgeAgentConversations'
import { tagImageTask } from './jobs/tagImage'
import { startJobKick } from './jobs/kick'
import { releaseStuckJobs, releaseStuckRuns } from './jobs/releaseStuck'
import { releaseStuckReservations } from './ai/reserve'
import { translateMediaTask } from './jobs/translateMedia'
import { translateDocTask } from './jobs/translateDoc'
import { seoRenameTask } from './jobs/seoRename'
import { LegacyTombstones } from './collections/LegacyTombstones'
import { AgentActions } from './collections/AgentActions'
import { AgentConversations } from './collections/AgentConversations'
import { AiUsage } from './collections/AiUsage'
import { AiRuns } from './collections/AiRuns'
import { aiRunSaveEndpoint, aiRunStartEndpoint, aiRunStatusEndpoint } from './endpoints/aiRuns'
import { draftProjectTask } from './jobs/draftProject'
import { wizardGuideTask } from './jobs/wizardGuide'
import { draftCategoryTask } from './jobs/draftCategory'
import { AiSettings } from './globals/AiSettings'
import { isFakeAi } from './ai/models'
import { aiAgentConfirmEndpoint, aiAgentEndpoint, aiAgentUndoEndpoint, aiDraftEndpoint, aiTagAxisEndpoint, aiTagNamesEndpoint, aiTranslateEndpoint, aiTagMediaEndpoint, aiTranslateMediaEndpoint } from './endpoints/ai'
import { trashEmptyEndpoint } from './endpoints/trashEmpty'
import { resendAdapter } from '@payloadcms/email-resend'
import { redirectsPlugin } from '@payloadcms/plugin-redirects'
import { hiddenFromEditor, isStaff } from './access'
import { SiteSettings } from './globals/SiteSettings'
import { Homepage } from './globals/Homepage'
import { Navigation } from './globals/Navigation'
import { s3Storage } from '@payloadcms/storage-s3'
import { mediaFileURL } from './lib/media/url'
import { tr } from '@payloadcms/translations/languages/tr'
import { localeDir, routing } from './i18n/routing'
import { migrations } from './migrations'

for (const key of ['PAYLOAD_SECRET', 'DATABASE_URL', 'MEDIA_PUBLIC_URL'])
  if (!process.env[key]) throw new Error(`${key} is not set`)

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export default buildConfig({
  admin: {
    user: Users.slug,
    // #273: Kolay Panel is always light (surface brief); hides the theme switch and ignores a stored dark choice.
    theme: 'light',
    dateFormat: 'd MMMM yyyy HH:mm',
    // #27: installable admin. Manifest is static (public/admin.webmanifest, scope /admin); no service worker (see PR).
    meta: {
      titleSuffix: '- Kefken Ahşap',
      icons: [
        { rel: 'icon', type: 'image/png', url: '/icon.png' },
        { rel: 'apple-touch-icon', url: '/brand/apple-touch-icon.png' },
      ],
      manifest: '/admin.webmanifest',
      other: { 'apple-mobile-web-app-capable': 'yes', 'mobile-web-app-capable': 'yes', 'theme-color': '#0b7a3e' },
    },
    importMap: {
      baseDir: path.resolve(dirname),
    },
    components: {
      graphics: { Logo: '/components/admin/Brand#Logo', Icon: '/components/admin/Brand#Icon' },
      beforeDashboard: ['/components/admin/EditorHome#EditorHome', '/components/admin/TranslationsPending#TranslationsPending'],
      beforeNavLinks: ['/components/admin/GaleriNavLink#GaleriNavLink'],
      Nav: '/components/admin/kolay/Nav#Nav',
      header: ['/components/admin/kolay/TabBar#TabBar'],
      views: {
        galeri: { Component: '/components/admin/GaleriView#GaleriView', path: '/galeri' },
        hazirlananlar: { Component: '/components/admin/HazirlananlarView#HazirlananlarView', path: '/hazirlananlar' },
        'yeni-proje': { Component: '/components/admin/YeniProjeView#YeniProjeView', path: '/yeni-proje' },
        'yeni-yazi': { Component: '/components/admin/YeniYaziView#YeniYaziView', path: '/yeni-yazi' },
        'cop-kutusu': { Component: '/components/admin/TrashView#TrashView', path: '/cop-kutusu' },
        'kategori-metni': { Component: '/components/admin/KategoriMetniView#KategoriMetniView', path: '/kategori-metni' },
        asistan: { Component: '/components/admin/AsistanView#AsistanView', path: '/asistan' },
      },
    },
  },
  // CSRF: in a deployed image (SITE_ENV) the auth cookie is accepted only from the site's own origin.
  // Local dev and CI run on varying ports, so no list there (SameSite=Lax cookie + JSON-only AI endpoints still apply).
  csrf: process.env.SITE_ENV && process.env.NEXT_PUBLIC_SITE_URL ? [new URL(process.env.NEXT_PUBLIC_SITE_URL).origin] : [],
  // Nothing uses GraphQL (the site reads through the Local API); off, scanners get a 404 and the duplicate-type schema build never runs.
  graphQL: { disable: true },
  collections: [Users, Media, Categories, Tags, Projects, References, Pages, Guides, Regions, Leads, LeadPhotos, OutgoingEmails, EmailTemplates, AiUsage, AiRuns, LegacyTombstones, AgentActions, AgentConversations],
  // Real e-mail only outside tests; without a key Payload logs e-mails to the console.
  email:
    process.env.RESEND_API_KEY && process.env.NODE_ENV !== 'test'
      ? resendAdapter({
          apiKey: process.env.RESEND_API_KEY,
          defaultFromAddress: 'bildirim@kefkenahsap.com',
          defaultFromName: 'Kefken Ahşap',
        })
      : undefined,
  globals: [SiteSettings, Homepage, Navigation, AiSettings],
  endpoints: [
    {
      // Liveness + DB reachability for the container healthcheck.
      path: '/health',
      method: 'get',
      handler: async ({ payload }) => {
        try {
          await payload.count({ collection: 'users' })
          // `ai` lets the e2e setup refuse to run against a server that would call OpenRouter.
          return Response.json({ ok: true, ai: isFakeAi() ? 'fake' : 'live' })
        } catch {
          return Response.json({ ok: false }, { status: 503 })
        }
      },
    },
    aiTranslateEndpoint,
    aiRunStartEndpoint,
    aiRunStatusEndpoint,
    aiRunSaveEndpoint,
    aiTranslateMediaEndpoint,
    aiTagMediaEndpoint,
    aiTagNamesEndpoint,
    aiTagAxisEndpoint,
    aiAgentConfirmEndpoint,
    aiAgentUndoEndpoint,
    aiDraftEndpoint,
    trashEmptyEndpoint,
    aiAgentEndpoint,
  ],
  // The admin is Turkish only (one editor, one language); content localization below is separate.
  i18n: {
    supportedLanguages: { tr },
    fallbackLanguage: 'tr',
    // Payload's own Turkish for the per-language publish button reads as machine translation.
    translations: {
      tr: {
        version: { publishIn: 'Yayınla: {{locale}}', publishAllLocales: 'Tüm dilleri yayınla' },
        // #277: Payload's trash/restore Turkish ("taşımayı düşünüyorsunuz", "Onarımı onaylayın") reads as machine translation.
        general: {
          // Count strings say "kayıt": Payload passes the plural label, and Turkish takes the singular after a number.
          aboutToTrash: '{{label}} <1>{{title}}</1> çöp kutusuna taşınacak. Emin misiniz?',
          aboutToTrashCount: 'Seçilen {{count}} kayıt çöp kutusuna taşınacak.',
          aboutToRestore: '{{label}} <1>{{title}}</1> geri yüklenecek. Emin misiniz?',
          aboutToRestoreCount: 'Seçilen {{count}} kayıt geri yüklenecek.',
          aboutToRestoreAsDraft: '{{label}} <1>{{title}}</1> taslak olarak geri yüklenecek. Emin misiniz?',
          aboutToRestoreAsDraftCount: 'Seçilen {{count}} kayıt taslak olarak geri yüklenecek.',
          aboutToPermanentlyDeleteTrash: 'Çöp kutusundaki <0>{{count}}</0> kayıt (<1>{{label}}</1>) kalıcı olarak silinecek. Emin misiniz?',
          confirmRestoration: 'Geri yüklemeyi onayla',
          deletePermanently: 'Çöp kutusuna atmadan kalıcı olarak sil',
          documentIsTrashed: 'Bu {{label}} çöp kutusunda; yalnızca görüntülenebilir.',
          trash: 'Çöp kutusu',
        },
        // The redirects plugin ships no Turkish.
        'plugin-redirects': {
          customUrl: 'Adres (URL)',
          documentToRedirect: 'Yönlendirilecek sayfa',
          fromUrl: 'Eski adres',
          internalLink: 'Sitedeki bir sayfa',
          redirectType: 'Yönlendirme türü',
          toUrlType: 'Hedef türü',
        },
      },
    },
  },
  localization: {
    // rtl: Arabic fields are edited right-to-left in the admin.
    // Short codes keep the header's language switcher narrow on a phone; panels spell the names out (src/i18n/localeNames).
    locales: routing.locales.map((code) => ({ code, label: code.toUpperCase(), rtl: localeDir(code) === 'rtl' })),
    defaultLocale: routing.defaultLocale,
    fallback: false,
    // #158: "Yayınla" publishes only the language on screen; "Tüm dilleri yayınla" is in its menu. An AI translation
    // saved as a draft therefore never goes live with a Turkish edit (tests/int/publish-locale.int.spec.ts).
    // Shared (non-localized) fields — photos, categories, künye numbers — go live with any one-language publish.
    // The Homepage global always publishes every language (see its beforeOperation hook).
    defaultLocalePublishOption: 'active',
  },
  // #203/#272: jobs left "processing" by a process that died would block their photo (concurrency key) or schedule forever.
  onInit: async (payload) => {
    const released = await releaseStuckJobs(payload, SystemDateTimeProvider).catch((err: unknown) => {
      payload.logger.warn({ err }, 'jobs: could not release stuck jobs')
      return 0
    })
    if (released) payload.logger.warn(`jobs: released ${released} stuck job(s)`)
    // #268: AI budget reservations of a process that died mid-call are closed at their estimate.
    const expired = await releaseStuckReservations(payload, SystemDateTimeProvider).catch((err: unknown) => {
      payload.logger.warn({ err }, 'ai: could not close expired budget reservations')
      return 0
    })
    if (expired) payload.logger.warn(`ai: closed ${expired} expired budget reservation(s)`)
    // #296: wizard runs left "running" by that process end "failed", so their job never pays again.
    const runs = await releaseStuckRuns(payload, SystemDateTimeProvider).catch((err: unknown) => {
      payload.logger.warn({ err }, 'ai: could not release stuck wizard runs')
      return 0
    })
    if (runs) payload.logger.warn(`ai: marked ${runs} stuck wizard run(s) failed`)
  },
  jobs: {
    tasks: [purgeExpiredLeads, purgeTrash, purgeAgentActions, purgeAgentConversations, tagImageTask, translateMediaTask, translateDocTask, seoRenameTask, wizardGuideTask, draftProjectTask, draftCategoryTask],
    // #272: no Payload crons. This hook only starts the in-process job kick (src/jobs/kick.ts): handleSchedules, then each
    // queue with its own limit, every 10 s. Started at server start (src/instrumentation.ts, #348); Payload calls this
    // hook where it starts its crons (first admin/REST request; not next build, migrations or scripts), a no-op once started. Assumes one app replica (docs/RUNBOOK.md).
    autoRun: (payload) => {
      startJobKick(payload)
      return []
    },
    // tagImage + translateMedia: one job per photo at a time (adds payload_jobs.concurrency_key).
    enableConcurrencyControl: true,
    // Never under Vitest: tests run the queue themselves, and a cron tick between a test's queue() and run() took the job
    // away from it (flaky ai-tag int test, #192).
    shouldAutoRun: () => process.env.NODE_ENV !== 'test',
  },
  // Fixed toolbar: the floating one only appears on text selection, which is hard on a phone.
  editor: lexicalEditor({ features: ({ defaultFeatures }) => [...defaultFeatures, FixedToolbarFeature()] }),
  secret: process.env.PAYLOAD_SECRET as string, // checked at module load above
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    // Schema changes only through migrations (src/migrations): push prompts block CI and are unsafe in prod.
    push: false,
    migrationDir: path.resolve(dirname, 'migrations'),
    prodMigrations: migrations,
    pool: {
      connectionString: process.env.DATABASE_URL || '',
    },
  }),
  sharp,
  upload: { limits: { fileSize: 25 * 1024 * 1024 } }, // lead photos are additionally capped at 10 MB by the form (#41)
  plugins: [
    // Manual redirects managed in the admin (old WP pages/attachments and future URL changes).
    // Bulk WP media redirects live in a JSON map (#32), not here.
    redirectsPlugin({
      collections: ['pages', 'categories', 'projects'],
      redirectTypes: ['301', '302'],
      // Same values (same enum), Turkish labels.
      redirectTypeFieldOverride: { options: [{ label: '301 - Kalıcı', value: '301' }, { label: '302 - Geçici', value: '302' }] },
      overrides: {
        labels: { singular: 'Yönlendirme', plural: 'Yönlendirmeler' },
        admin: { group: 'Yönetim', hidden: hiddenFromEditor, useAsTitle: 'from', listSearchableFields: ['from'], hideAPIURL: true },
        access: { read: () => true, create: isStaff, update: isStaff, delete: isStaff },
      },
    }),
    s3Storage({
      collections: {
        media: {
          // Optional key prefix per environment (e.g. "dev") when environments share one bucket.
          // Always defined ("" when unset) so the media.prefix column exists in every environment and one schema fits all.
          prefix: process.env.S3_PREFIX ?? '',
          disablePayloadAccessControl: true,
          generateFileURL: ({ filename, prefix }) => mediaFileURL(filename, prefix),
        },
      },
      bucket: process.env.S3_BUCKET || '',
      config: {
        endpoint: process.env.S3_ENDPOINT,
        region: process.env.S3_REGION || 'auto',
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
        },
      },
    }),
  ],
})
