// Icons that follow the commemorative looks of the login screen (calendar.js): in each season the browser tab, the
// shortcut and the installed app show the GMAC icon with that season's accessory. The pictures are made by
// scripts/build-seasonal-icons.mjs into public/images/seasonal-icons/. Shared by the server (manifest) and the screens.
import { loginSeason, seasonPeriods } from './calendar.js'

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

// Tab icon and shortcut icon of the page (index.html), by the browser's date like the login look ("?tema=" previews it).
export function applySeasonIcons(season = loginSeason()) {
  const icons = seasonIcons(season)
  if (!icons) return
  document.querySelector('link[rel="icon"]')?.setAttribute('href', icons.favicon)
  document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', icons.touch)
}
