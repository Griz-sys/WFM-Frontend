import { afterEach, describe, expect, it } from 'vitest'
import globalCss from './global.css?raw'
import redesignCss from './redesign.css?raw'

// Every member of an absent grid's review starts lit, so the hovered one has to stand out from them.
describe('a lit member on the drawing', () => {
  afterEach(() => {
    document.head.innerHTML = ''
    document.body.innerHTML = ''
  })

  it('is drawn wider while its row is hovered', () => {
    const style = document.createElement('style')
    style.textContent = `${globalCss}\n${redesignCss}`
    document.head.append(style)
    document.body.innerHTML = '<svg><rect id="lit" class="member-shape" data-lit="true"></rect><rect id="hovered" class="member-shape" data-lit="true" data-hovered="true"></rect></svg>'
    const width = (id: string) => Number(getComputedStyle(document.getElementById(id)!).strokeWidth)
    expect(width('hovered')).toBeGreaterThan(width('lit'))
  })
})
