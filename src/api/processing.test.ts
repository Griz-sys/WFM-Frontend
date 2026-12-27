import { describe, expect, it } from 'vitest'

import { gridEditsOf, type PageGridEdits } from './processing'

describe('gridEditsOf', () => {
  it('keeps everything Undo has to send back, with what an absent grid adds', () => {
    const edits: PageGridEdits = {
      grids: [
        {
          label: 'C',
          orientation: 'vertical',
          x: 640,
          y: 300,
          slope: null,
          real_angle: null,
          reference: 'B',
          distance_text: '30\'-0"',
          distance_in: 360,
          base: false,
          replaces: null,
          absent: true,
          span: [300, 1500],
          off: [[500, 400, 640, 400]],
        },
      ],
      deleted: ['9'],
      primary: { A: [0, 0, 0, 100] },
      absent_ignored: ['D'],
    }
    expect(gridEditsOf(edits)).toEqual(edits)
  })

  it('is empty for a page without edits', () => {
    expect(gridEditsOf({})).toEqual({ grids: [], deleted: [] })
    expect(gridEditsOf(null)).toEqual({ grids: [], deleted: [] })
  })
})
