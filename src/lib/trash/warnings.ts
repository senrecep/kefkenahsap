/** #281: what the trash confirmation tells the editor before a category goes to the trash (it does not block). */
export function categoryTrashWarnings(input: { photos: number; legacyTarget: boolean }): string[] {
  return [
    ...(input.photos > 0 ? [`Bu kategoride ${input.photos} fotoğraf var; kategorisiz kalırlar.`] : []),
    ...(input.legacyTarget ? ['Eski sitedeki bu sayfanın adresi buraya yönleniyor; kategori çöp kutusundayken o adres “Sayfa bulunamadı” gösterir.'] : []),
  ]
}
