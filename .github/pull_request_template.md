## Özet

<!-- Ne değişti, neden. -->

Closes #
Part of #

## Kabul ölçütleri

- [ ] 

## Migration

<!-- `src/migrations/` değişmediyse bu bölümü silin. -->

- [ ] Migration additive (kolon/tablo ekler; silme, yeniden adlandırma ayrı PR'da)
- [ ] `bun run generate:types` + `bun run generate:importmap` çalıştı, `bun run check:generated` temiz
- [ ] Boş veritabanında `bun run migrate` çalıştı
- [ ] Veri dönüştürüyor (backfill, taşıma, silme): son prod dump kopyasında prova yapıldı, `bun scripts/ops/rehearse-migration.ts` çıktısı aşağıda (RUNBOOK → Migration rehearsal)
- [ ] Merge sonrası: deploy job'ında "Pre-deploy dump" adımı çalıştı ve `pre-deploy dump taken` yazdı (karar 91; RUNBOOK → Pre-deploy dump)

<details><summary>Prova çıktısı (satır sayıları)</summary>

```
```

</details>
