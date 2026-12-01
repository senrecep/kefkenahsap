/** #281: what the trash confirmation tells the editor before a category goes to the trash (it does not block). */
export function categoryTrashWarnings(input: { photos: number; legacyTarget: boolean }): string[] {
  return [
    ...(input.photos > 0 ? [`Bu kategoride ${input.photos} fotoğraf var; kategorisiz kalırlar.`] : []),
    ...(input.legacyTarget ? ['Eski sitedeki bu sayfanın adresi buraya yönleniyor; kategori çöp kutusundayken o adres “Sayfa bulunamadı” gösterir.'] : []),
  ]
}

/**
 * #282: a `pages` doc shows only through its fixed route (CMS_PAGES), which falls back to the in-repo text when the doc
 * is gone. So an old WP address that 301s there keeps working, with other text: the editor is told that, not a 404.
 */
export function pageTrashWarnings(input: { legacyTarget: boolean }): string[] {
  return input.legacyTarget ? ['Eski sitedeki bu sayfanın adresi buraya yönleniyor; sayfa çöp kutusundayken o adreste sitenin hazır metni görünür.'] : []
}
