import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Dialog } from './Dialog'

function renderDialog(movable?: boolean) {
  render(
    <Dialog open onOpenChange={() => {}} title="Add Grid Line" movable={movable}>
      <p>Body</p>
    </Dialog>,
  )
  return {
    dialog: screen.getByRole('dialog', { name: 'Add Grid Line' }),
    title: screen.getByRole('heading', { name: 'Add Grid Line' }),
    overlay: document.querySelector('.dialog-overlay'),
  }
}

function drag(title: HTMLElement, from: [number, number], to: [number, number]) {
  fireEvent.pointerDown(title, { button: 0, clientX: from[0], clientY: from[1] })
  fireEvent.pointerMove(window, { clientX: to[0], clientY: to[1] })
  fireEvent.pointerUp(window)
}

describe('Dialog', () => {
  it('is modal, with an overlay, and stays put by default', () => {
    const { dialog, title, overlay } = renderDialog()
    expect(overlay).toBeInTheDocument()
    drag(title, [100, 100], [160, 140])
    expect(dialog.style.translate).toBe('')
  })

  it('follows the title bar when movable, and is still modal', () => {
    const { dialog, title, overlay } = renderDialog(true)
    expect(overlay).toBeInTheDocument()
    drag(title, [100, 100], [160, 140])
    expect(dialog.style.translate).toBe('60px 40px')
  })

  it('blurs the page behind its overlay by default', () => {
    expect(renderDialog().overlay).not.toHaveClass('dialog-overlay--plain')
  })

  it('only darkens the page behind it when asked not to blur', () => {
    render(
      <Dialog open onOpenChange={() => {}} title="Pen of this line" blur={false}>
        <p>Body</p>
      </Dialog>,
    )
    expect(document.querySelector('.dialog-overlay')).toHaveClass('dialog-overlay', 'dialog-overlay--plain')
  })

  it('keeps its standard width unless asked to fit its content', () => {
    expect(renderDialog().dialog).not.toHaveClass('dialog--fit')
  })

  it('grows to fit its content when asked', () => {
    render(
      <Dialog open onOpenChange={() => {}} title="Wide table" fitContent>
        <p>Body</p>
      </Dialog>,
    )
    expect(screen.getByRole('dialog', { name: 'Wide table' })).toHaveClass('dialog', 'dialog--fit')
  })

  describe('when not modal', () => {
    function renderBesidePage() {
      const onOpenChange = vi.fn()
      const onPage = vi.fn()
      render(
        <>
          <button type="button" onClick={onPage}>
            Page button
          </button>
          <Dialog open onOpenChange={onOpenChange} title="Add Grid Line" modal={false}>
            <p>Body</p>
          </Dialog>
        </>,
      )
      return { onOpenChange, onPage }
    }

    it('has no overlay, and the page behind it keeps working', async () => {
      const { onPage } = renderBesidePage()
      expect(document.querySelector('.dialog-overlay')).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Page button' }))
      expect(onPage).toHaveBeenCalledOnce()
    })

    it('stays open when the page is clicked or focused, and closes on Escape', async () => {
      const { onOpenChange } = renderBesidePage()
      await userEvent.click(screen.getByRole('button', { name: 'Page button' }))
      screen.getByRole('button', { name: 'Page button' }).focus()
      expect(onOpenChange).not.toHaveBeenCalled()
      expect(screen.getByRole('dialog', { name: 'Add Grid Line' })).toBeInTheDocument()
      await userEvent.keyboard('{Escape}')
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })
  })

  it('stops following once the pointer is released', () => {
    const { dialog, title } = renderDialog(true)
    drag(title, [100, 100], [160, 140])
    fireEvent.pointerMove(window, { clientX: 400, clientY: 400 })
    expect(dialog.style.translate).toBe('60px 40px')
  })

  it('continues from where it was left on the next drag', () => {
    const { dialog, title } = renderDialog(true)
    drag(title, [100, 100], [160, 140])
    drag(title, [200, 200], [210, 215])
    expect(dialog.style.translate).toBe('70px 55px')
  })

  describe('at the edges of the window', () => {
    // jsdom has no layout: give the dialog a box 400 x 300 at (100, 50)
    function renderPlaced() {
      const view = renderDialog(true)
      view.dialog.getBoundingClientRect = () =>
        ({ left: 100, top: 50, right: 500, bottom: 350, width: 400, height: 300, x: 100, y: 50, toJSON: () => ({}) }) as DOMRect
      return view
    }

    it('stops at the right and bottom edges', () => {
      const { dialog, title } = renderPlaced()
      drag(title, [0, 0], [window.innerWidth * 3, window.innerHeight * 3])
      expect(dialog.style.translate).toBe(`${window.innerWidth - 500}px ${window.innerHeight - 350}px`)
    })

    it('stops at the left and top edges', () => {
      const { dialog, title } = renderPlaced()
      drag(title, [0, 0], [-window.innerWidth * 3, -window.innerHeight * 3])
      expect(dialog.style.translate).toBe('-100px -50px')
    })
  })
})
