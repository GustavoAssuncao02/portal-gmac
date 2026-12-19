// Patrimônio (2026-12-19): the things the company owns and keeps (notebooks, tools, machines, furniture, vehicles), each one
// with a number of its own. Shared by the server (server/fixedAssets.js) and the screen (src/FixedAssetsScreen.jsx).
// The user's decisions: one number per unit (PAT-0001), also for what already has a numbered plate; no term of
// responsibility; no depreciation; nothing linked to Máquinas or to any other screen; administrators and administrative
// employees do everything.
export const situations = [['in_use', 'Em uso'], ['stored', 'Guardado'], ['maintenance', 'Em manutenção']]
// Nothing is deleted: what left the company is written off, with the reason and the day, and its number is never used again.
export const WRITTEN_OFF = 'written_off'
export const situationLabel = (key) => key === WRITTEN_OFF ? 'Baixado' : situations.find(([value]) => value === key)?.[1] || ''
export const situationOf = (asset) => asset.writeOff ? WRITTEN_OFF : asset.situation
export const writeOffReasons = [['sold', 'Vendido'], ['discarded', 'Descartado'], ['lost', 'Perdido'], ['stolen', 'Furtado ou roubado'], ['donated', 'Doado'], ['mistake', 'Cadastrado por engano'], ['other', 'Outro motivo']]
export const writeOffLabel = (key) => writeOffReasons.find(([value]) => value === key)?.[1] || ''

export const MAX_QUANTITY = 100
export const limits = { name: 120, brand: 60, model: 80, serialNumber: 80, place: 80, responsible: 120, supplier: 120, invoiceNumber: 40, notes: 2000, plate: 20, writeOffNote: 500 }

// The first categories; "Categorias" on the screen changes them (the icons are drawn by src/MaterialAppearance.jsx).
export const defaultAssetCategories = [
  { key: 'informatica', label: 'Informática', icon: 'Laptop' }, { key: 'ferramentas', label: 'Ferramentas', icon: 'Wrench' }, { key: 'maquinas', label: 'Máquinas', icon: 'Cog' },
  { key: 'moveis', label: 'Móveis', icon: 'Armchair' }, { key: 'veiculos', label: 'Veículos', icon: 'Car' }, { key: 'outros', label: 'Outros', icon: 'Package' },
]
export const assetCategoryIcons = ['Laptop', 'Monitor', 'Smartphone', 'Tablet', 'Printer', 'Server', 'Router', 'Keyboard', 'Headphones', 'Camera', 'Tv', 'Projector', 'Wrench', 'Hammer', 'Drill', 'Ruler', 'Gauge', 'Scissors', 'PaintBucket', 'SprayCan', 'Cog', 'Zap', 'Battery', 'Plug',
  'Fan', 'AirVent', 'Refrigerator', 'Microwave', 'Coffee', 'Armchair', 'Lamp', 'BookOpen', 'Archive', 'Car', 'Truck', 'Forklift', 'Bike', 'Fuel', 'HardHat', 'Shield', 'FireExtinguisher', 'BriefcaseMedical', 'Construction', 'Container', 'Building2', 'Package', 'Tag', 'Star']

export const assetNumber = (value) => `PAT-${String(value).padStart(4, '0')}`
const automatic = /^PAT-(\d{4,6})$/
// The number of the plate something already has: digits alone (or with PAT) follow the same shape of the system, "45" is
// PAT-0045; anything else stays as it is on the plate. Null when it cannot be a number.
export function plateNumber(text) {
  const value = String(text ?? '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR'), digits = /^(?:PAT[ -]?)?(\d{1,6})$/.exec(value)
  if (digits) return Number(digits[1]) > 0 ? assetNumber(Number(digits[1])) : null
  return value.length <= limits.plate && /^[A-Z0-9][A-Z0-9 ./-]*$/.test(value) ? value : null
}
// One more than the largest there is: the numbers below stay free for the plates that already exist.
export const nextAssetNumber = (assets) => assets.reduce((largest, asset) => Math.max(largest, Number(automatic.exec(asset.number)?.[1] || 0)), 0) + 1
// PAT-0007, or "PAT-0007 a PAT-0009".
export const numberRange = (numbers) => numbers.length > 1 ? `${numbers[0]} a ${numbers.at(-1)}` : numbers[0] || ''

// '' without a warranty informed.
export const warrantyState = (asset, today) => !asset.warrantyUntil ? '' : asset.warrantyUntil < today ? 'expired' : 'valid'
export const totalCents = (assets) => assets.reduce((sum, asset) => sum + (asset.valueCents || 0), 0)

// The link printed on the label (its QR code): the portal opens on the asset after the login (src/fixedAssetLink.js).
export const ASSET_PARAMETER = 'patrimonio'
export const assetLink = (origin, number) => `${origin}/?${ASSET_PARAMETER}=${encodeURIComponent(number)}`
// Sizes of the label sheets: the A4 of 33 labels sold everywhere (25,4 × 63,5 mm) or one label per page (label printer).
export const labelLayouts = {
  sheet: { label: 'Folha A4', detail: '33 etiquetas por folha, de 63,5 × 25,4 mm', columns: 3, rows: 11 },
  single: { label: 'Impressora de etiquetas', detail: 'Uma etiqueta por página, de 60 × 30 mm' },
}
