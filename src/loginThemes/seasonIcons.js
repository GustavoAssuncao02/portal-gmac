// Icons that follow the commemorative looks of the login screen (calendar.js): in each season the browser tab, the
// shortcut and the installed app show the GMAC icon with that season's accessory. The pictures are made by
// scripts/build-seasonal-icons.mjs into public/images/seasonal-icons/. Shared by the server (manifest) and the screens.
import { seasonPeriods } from './calendar.js'

const seasons = new Set(seasonPeriods.map((period) => period.id))
const file = (season, format) => `/images/seasonal-icons/${season}-${format}.png`

// Icons of a season ('christmas', 'new-year'...); null outside the seasons, when the normal icons stay.
export function seasonIcons(season) {
  if (!seasons.has(season)) return null
  return {
    favicon: file(season, 'favicon'),
    touch: file(season, '192'),
    manifest: [
      { src: file(season, '192'), sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: file(season, '512'), sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: file(season, 'maskable-512'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}

// Tab icon and shortcut icon of the page (index.html), the same look as the login; outside the seasons, the normal ones.
export function applySeasonIcons(season) {
  const icons = seasonIcons(season)
  for (const [rel, seasonal] of [['icon', icons?.favicon], ['apple-touch-icon', icons?.touch]]) {
    const link = document.querySelector(`link[rel="${rel}"]`)
    if (!link) continue
    link.dataset.normal ||= link.getAttribute('href')
    link.setAttribute('href', seasonal || link.dataset.normal)
  }
}
