/** Weight display. Units are always named (PRD §4.4); OD-06 decides which system leads. */
export interface Amounts {
  lb: string
  kg: string
  short_tons: string
  tonnes: string
}

const number = (value: string, digits: number) =>
  Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })

export const formatLb = (a: Amounts) => `${number(a.lb, 0)} lb`
export const formatKg = (a: Amounts) => `${number(a.kg, 0)} kg`
export const formatTons = (a: Amounts) => `${number(a.short_tons, 2)} US tons`
export const formatTonnes = (a: Amounts) => `${number(a.tonnes, 2)} t`

/** Short form for tables: "1,040" (lb). */
export const lbValue = (a: Amounts | null | undefined) => (a ? number(a.lb, 0) : null)

/** feet-inches of a millimetre total, e.g. 12192 → 40'-0" (rounded to the inch). */
export function feetInches(mm: string | null): string | null {
  if (mm == null) return null
  const inches = Math.round(Number(mm) / 25.4)
  return `${Math.floor(inches / 12).toLocaleString('en-US')}'-${inches % 12}"`
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/** Feet-inches of a signed millimetre value to the nearest 1/16", as the backend writes a grid
 *  position (19'-1 1/2"), so a figure computed here matches one it sent. The feet carry no
 *  thousands separator: the backend's length parser refuses one, and the text goes back into inputs. */
export function signedFeetInchesSixteenths(mm: string | null): string | null {
  if (mm == null) return null
  const value = Number(mm)
  const sixteenths = Math.round((Math.abs(value) / 25.4) * 16)
  const feet = Math.floor(sixteenths / 192)
  const inches = Math.floor((sixteenths % 192) / 16)
  const part = sixteenths % 16
  const fraction = part ? ` ${part / gcd(part, 16)}/${16 / gcd(part, 16)}` : ''
  return `${value < 0 && sixteenths > 0 ? '-' : ''}${feet}'-${inches}${fraction}"`
}

/** Like feetInches, for coordinates and elevations that may be negative. */
export function signedFeetInches(mm: string | null): string | null {
  if (mm == null) return null
  const value = Number(mm)
  const text = feetInches(String(Math.abs(value)))
  return value < 0 && text !== `0'-0"` ? `-${text}` : text
}
