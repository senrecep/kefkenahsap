'use client'

import {
  FilePen,
  FolderPlus,
  House,
  ImagePlus,
  Images,
  Inbox,
  MessageCircle,
  Plus,
  X,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef } from 'react'

import { activeTab, type ShellTab, type TabKey } from './tabs'

const icons: Record<TabKey, LucideIcon> = {
  home: House,
  photos: Images,
  add: Plus,
  assistant: MessageCircle,
  leads: Inbox,
}
const itemIcons: Record<string, LucideIcon> = {
  'Fotoğraf ekle': ImagePlus,
  'Yeni proje': FolderPlus,
  'Yeni yazı': FilePen,
}

export function TabBarClient({ tabs }: { tabs: ShellTab[] }) {
  const current = activeTab(tabs, usePathname() ?? '')
  const sheet = useRef<HTMLDialogElement>(null)
  const close = () => sheet.current?.close()

  // From 1024px up the bar is display: none; an open modal sheet inside it would leave the page inert and invisible.
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1024px)')
    const onChange = () => wide.matches && sheet.current?.close()
    wide.addEventListener('change', onChange)
    return () => wide.removeEventListener('change', onChange)
  }, [])

  return (
    <nav className="kp-tabbar" aria-label="Ana menü">
      <ul
        className="kp-tabbar__list"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map((tab) => {
          const Icon = icons[tab.key]
          const icon = <Icon className="kp-tabbar__icon" aria-hidden strokeWidth={1.75} size={24} />
          return (
            <li key={tab.key}>
              {tab.href ? (
                <Link
                  className="kp-tabbar__cell"
                  href={tab.href}
                  prefetch={false}
                  aria-current={current === tab.key ? 'page' : undefined}
                >
                  {icon}
                  <span>{tab.label}</span>
                </Link>
              ) : (
                <button
                  type="button"
                  className="kp-tabbar__cell kp-tabbar__cell--add"
                  aria-haspopup="dialog"
                  data-active={current === tab.key || undefined}
                  onClick={() => sheet.current?.showModal()}
                >
                  <span className="kp-tabbar__plus">{icon}</span>
                  <span>{tab.label}</span>
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <dialog
        ref={sheet}
        className="kp-sheet"
        aria-labelledby="kp-sheet-title"
        // The dialog has no padding, so only a tap on its backdrop hits the element itself.
        onClick={(e) => e.target === e.currentTarget && close()}
      >
        <div className="kp-sheet__body">
          <div className="kp-sheet__head">
            <h2 id="kp-sheet-title" className="kp-sheet__title">
              Ne eklemek istiyorsunuz?
            </h2>
            <button type="button" className="kp-sheet__close" onClick={close}>
              <X aria-hidden strokeWidth={1.75} size={24} />
              <span>Kapat</span>
            </button>
          </div>
          <ul className="kp-sheet__list">
            {tabs
              .find((t) => t.key === 'add')
              ?.items.map((item) => {
                const Icon = itemIcons[item.label] ?? Plus
                return (
                  <li key={item.href}>
                    <Link
                      className="kp-sheet__row"
                      href={item.href}
                      prefetch={false}
                      onClick={close}
                    >
                      <Icon aria-hidden strokeWidth={1.75} size={24} />
                      <span>{item.label}</span>
                    </Link>
                  </li>
                )
              })}
          </ul>
        </div>
      </dialog>
    </nav>
  )
}
