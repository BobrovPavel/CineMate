# CineMate Brand Assets

Vector and raster icon pack matching the CineMate brand palette.

## Files

### SVG (Vector)
- `svg/cinemate-logo-dark.svg` — Main horizontal header logo for dark backgrounds (`#0B0B10` / `#15151D`), wordmark outlined from Google Fonts **Unbounded** (Bold)
- `svg/cinemate-logo-light.svg` — Horizontal header logo for light backgrounds (`#F6F6F9` / `#FFFFFF`), wordmark outlined from Google Fonts **Unbounded** (Bold)
- `svg/cinemate-mark.svg` — Symbol only (transparent background)
- `svg/favicon.svg` — Modern SVG favicon (`64×64` viewBox)
- `svg/cinemate-mark-mono-white.svg` — Monochrome white mark with play-cutout mask
- `svg/cinemate-mark-mono-black.svg` — Monochrome dark mark (`#121219`) with play-cutout mask

### ICO
- `ico/favicon.ico` — Multi-resolution favicon (`16×16`, `32×32`, `48×48`, `64×64`)

### PNG
- `png/apple-touch-icon.png` — `180×180` on `#0B0B10` dark canvas (iOS / Safari)
- `png/android-chrome-192x192.png` — `192×192` on `#0B0B10` dark canvas (Android)
- `png/android-chrome-512x512.png` — `512×512` on `#0B0B10` dark canvas (Android / PWA)
- `png/maskable-icon-512x512.png` — `512×512` PWA adaptive maskable icon (mark inside 60% safe zone)
- `png/og-image-1200x630.png` — `1200×630` Open Graph social preview
- `png/icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-64.png`, `icon-96.png`, `icon-128.png`, `icon-180.png`, `icon-192.png`, `icon-256.png`, `icon-512.png` — Transparent symbol PNGs

## Brand Palette
- **Dark Canvas:** `#0B0B10`
- **Dark Surface:** `#15151D`
- **Dark Accent:** `#9384FF`
- **Dark Strong Accent:** `#6B57EE`
- **Light Canvas:** `#F6F6F9`
- **Light Surface:** `#FFFFFF`
- **Light Accent:** `#5B46E5`
- **Light Text:** `#121219`

## Suggested HTML

```html
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/assets/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="manifest" href="/assets/site.webmanifest">
<meta property="og:image" content="/assets/og-image-1200x630.png">
<meta name="twitter:card" content="summary_large_image">
```

## Проверка (2026-12-14, логотипы и OG-картинка обновлены 2026-12-16)
- Опорные цвета совпадают с токенами `docs/DESIGN.md`: `canvas` `#0B0B10` / `#F6F6F9`,
  `accent` `#9384FF` / `#5B46E5`, `accent-strong` `#6B57EE`, `ink` светлой темы `#121219`.
  Промежуточные оттенки градиентов (`#9C8EFF`, `#8472FC`, `#8A6CFF`, `#5E38CA`, `#4824A8` и др.) —
  только внутри этих файлов, в токены их не переносим.
- Фон PNG-иконок для приложения и OG-картинки — ровно `#0B0B10`; `icon-*.png` прозрачные.
- Maskable-иконка: знак занимает 60 % ширины, в безопасной зоне.
- Словесная часть логотипа — Unbounded Bold, переведённая в кривые (шрифт сайта); «Cine» в тёмной
  версии — `#FFFFFF` (токен `ink` — `#F3F3F7`, разница незаметна). `viewBox` логотипов — `0 0 870 180`.
- Пути `/assets/...` в `site.webmanifest` и в «Suggested HTML» — пример; при подключении на сайт
  пути выбираются заново.

Здесь лежат исходники. На сайт файлы копируются в `frontend/` при подключении (#325, #326).
