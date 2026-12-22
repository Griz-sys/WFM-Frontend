import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import globalCss from './global.css?raw'
import redesignCss from './redesign.css?raw'

// The invisible hit line (and the highlight halo) are wider than the line they sit on. If the
// hover style thins them, the pointer leaves them, hover ends, they widen again, and the cursor
// flickers whenever it is near a grid line but not on it.
describe('grid overlay hover style', () => {
  let style: HTMLStyleElement
  let svg: SVGSVGElement

  beforeEach(() => {
    style = document.createElement('style')
    style.textContent = `${globalCss}\n${redesignCss}`
    document.head.append(style)
    document.body.innerHTML = `
      <svg class="grid-overlay grid-overlay--editable">
        <g data-hover="true">
          <line class="grid-overlay__halo"></line>
          <line id="plain"></line>
          <line class="grid-overlay__hit"></line>
        </g>
      </svg>`
    svg = document.querySelector('svg')!
  })

  afterEach(() => {
    style.remove()
    document.body.innerHTML = ''
  })

  const width = (selector: string) => getComputedStyle(svg.querySelector(selector)!).strokeWidth

  it('thickens the drawn line while hovered', () => {
    expect(width('#plain')).toBe('3')
  })

  it('keeps the hit line at its full width while hovered', () => {
    expect(width('.grid-overlay__hit')).toBe('12')
  })

  it('keeps the highlight halo at its full width while hovered', () => {
    expect(width('.grid-overlay__halo')).toBe('12')
  })
})
