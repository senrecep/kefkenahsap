import { getTranslations } from 'next-intl/server'

import { buttonClass } from '@/components/ui/button'
import { HeroSlides } from '@/components/home/HeroSlides'
import { Container } from '@/components/ui/Container'
import { Picture } from '@/components/ui/Picture'
import { WhatsAppButton } from '@/components/ui/WhatsAppButton'
import { Link } from '@/i18n/navigation'
import type { Locale } from '@/i18n/routing'
import { focalPosition, type MediaLike } from '@/lib/media/image'

/**
 * First viewport: a real job photo with the H1 + one sentence + WhatsApp / Teklif al. md+: full-bleed, text bottom-left on a
 * scrim; phones: a 16:9 photo above the text (#400).
 * `slides` (#187): the photos that follow `image`, crossfading on the client; the first photo renders as it always has.
 */
export async function Hero({ locale, image, mobileImage, slides = [], heading, subheading, priority = true, first = true }: { locale: Locale; image: MediaLike | null; mobileImage?: MediaLike | null; slides?: MediaLike[]; heading?: string | null; subheading?: string | null; priority?: boolean; first?: boolean }) {
  const t = await getTranslations('Home')
  const tCta = await getTranslations('Cta')
  // One h1 per page: only the first hero's title; a second hero block is a section (h2) styled the same.
  const Title = first ? 'h1' : 'h2'
  const photo = 'absolute! inset-0 h-full !aspect-auto'
  const framing = 'object-[var(--focal-sm)] md:object-[var(--focal)]'
  // md+: a landscape photo covers the hero at more CSS px than sizes="100vw" says: never below w960 (w800 was visibly
  // softer, #129). Phones (#400): the 16:9 box shows the whole landscape photo at ~100vw, so `mobileImage`, else the
  // photo itself, offers every width (w800 at 2x, w1280 at 3x) instead of the desktop floor; the 9:16 crop is gone (#399).
  const firstPhoto = image && (
    <Picture media={image} mobile={mobileImage ?? image} sizes="100vw" minWidth={960} priority={priority} className={`${photo} motion-safe:animate-settle`} imgClassName={framing} />
  )
  return (
    // Phones stack a 16:9 photo over the text on Ink (#400): nearly the whole photo shows, and the H1 never covers the
    // work (or the watermark) at its foot. From md the text sits on the photo, over the scrim.
    <section className="relative isolate flex flex-col justify-end overflow-hidden bg-ink text-white md:h-[78vh] md:max-h-[56rem] md:min-h-[30rem]">
      {image && (
        <div
          data-hero-photo
          // A slideshow clips its own photos: its phone controls hang below this box, onto the text ground.
          className={`relative aspect-video shrink-0 md:absolute md:aspect-auto md:inset-0 md:-z-10 ${slides.length ? '' : 'overflow-hidden'}`}
          // Without an editor's focal point: low on desktop (full width, the worked surface sits low). The phone's 16:9 box
          // crops a 16:9 photo not at all and a wider one only sideways (x stays centred); only a taller `mobileImage` is
          // cut in height, and for a near-square one (~56% of its height shows) 66% keeps the deck, not the lawn under it.
          style={{ ['--focal' as string]: focalPosition(image), ['--focal-sm' as string]: focalPosition(mobileImage ?? image, '50% 66%') }}
        >
          {slides.length ? (
            <HeroSlides
              labels={{ group: t('heroSlides'), pause: t('heroPause'), play: t('heroPlay'), slides: [image, ...slides].map((_, i) => t('heroSlide', { n: i + 1, total: slides.length + 1 })) }}
              slides={slides.map((m, i) => (
                // Each photo frames on its own focal point (the vars above are the first photo's).
                // No 9:16 crop here (#397): the phone box is 16:9 (#400), so the 400px crop was upscaled ~3x and cut again.
                // They load after the LCP, so the landscape sizes cost no first paint.
                <span key={i} className="absolute inset-0" style={{ ['--focal' as string]: focalPosition(m), ['--focal-sm' as string]: focalPosition(m, '50% 66%') }}>
                  <Picture media={m} sizes="100vw" minWidth={960} className={photo} imgClassName={framing} />
                </span>
              ))}
            >
              {firstPhoto}
            </HeroSlides>
          ) : (
            firstPhoto
          )}
        </div>
      )}
      {/* md+: this block lies over the photo layer, where the slideshow's controls are: only its own content takes clicks. */}
      <div className="relative w-full md:pointer-events-none">
        {/* md+: scrim anchored to the text block, not the section: 0.64 ink under the H1 and subline keeps white text ≥4.5:1 even over a white patch or the watermark, at any viewport height; it fades out over 6rem above the H1. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 bottom-0 -z-10 hidden motion-safe:animate-scrim bg-[linear-gradient(to_top,rgb(29_31_28/0.64)_calc(100%-6rem),transparent)] md:block" />
        {/* Phones: with a slideshow, its controls sit in the top 3rem of this block. */}
        <Container className={`${slides.length ? 'pt-[4.25rem]' : 'pt-7'} pb-24 md:pt-0 lg:pb-16 md:[&>*]:pointer-events-auto`}>
          <Title className="max-w-[22ch] text-[clamp(2.1rem,5vw,3.6rem)] leading-[1.08] text-white">{heading || t('heroTitle')}</Title>
          <p className="mt-4 max-w-[52ch] text-[1.0625rem] text-white/85 md:text-lg md:text-white">{subheading || t('heroText')}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <WhatsAppButton locale={locale} place="hero" />
            <Link href="/iletisim" className={buttonClass.onPhoto}>
              {tCta('quote')}
            </Link>
          </div>
        </Container>
      </div>
    </section>
  )
}

/** The page title when no hero renders (none enabled, or it failed): the homepage still has its h1 and one-line pitch. */
export async function HomeTitle() {
  const t = await getTranslations('Home')
  return (
    <Container as="header" className="pt-10 md:pt-16">
      <h1 className="max-w-[22ch] text-[clamp(2rem,4vw,3rem)] leading-[1.15] tracking-[-0.025em]">{t('heroTitle')}</h1>
      <p className="mt-4 max-w-[52ch] text-[1.0625rem] text-ink-soft md:text-lg">{t('heroText')}</p>
    </Container>
  )
}
