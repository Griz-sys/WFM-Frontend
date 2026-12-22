import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useDropFiles } from './useDropFiles'

function Probe({ onFiles, enabled = true }: { onFiles: (files: File[]) => void; enabled?: boolean }) {
  const dragging = useDropFiles(onFiles, { enabled })
  return <p>{dragging ? 'dragging' : 'idle'}</p>
}

const pdf = new File(['%PDF'], 'GA.pdf', { type: 'application/pdf' })
const text = new File(['x'], 'notes.txt', { type: 'text/plain' })

describe('useDropFiles', () => {
  it('is dragging while files are held over the window, and idle again when they leave', () => {
    render(<Probe onFiles={() => {}} />)
    act(() => void fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'] } }))
    expect(screen.getByText('dragging')).toBeInTheDocument()
    act(() => void fireEvent.dragLeave(window, { dataTransfer: { types: ['Files'] } }))
    expect(screen.getByText('idle')).toBeInTheDocument()
  })

  it('ignores a drag that is not carrying files (selected text, say)', () => {
    render(<Probe onFiles={() => {}} />)
    act(() => void fireEvent.dragEnter(window, { dataTransfer: { types: ['text/plain'] } }))
    expect(screen.getByText('idle')).toBeInTheDocument()
  })

  it('hands over only the PDFs dropped', () => {
    const onFiles = vi.fn()
    render(<Probe onFiles={onFiles} />)
    fireEvent.drop(window, { dataTransfer: { types: ['Files'], files: [pdf, text] } })
    expect(onFiles).toHaveBeenCalledWith([pdf])
  })

  it('hands over nothing when no PDF was dropped', () => {
    const onFiles = vi.fn()
    render(<Probe onFiles={onFiles} />)
    fireEvent.drop(window, { dataTransfer: { types: ['Files'], files: [text] } })
    expect(onFiles).not.toHaveBeenCalled()
  })

  it('does nothing while it is off', () => {
    const onFiles = vi.fn()
    render(<Probe onFiles={onFiles} enabled={false} />)
    fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'] } })
    fireEvent.drop(window, { dataTransfer: { types: ['Files'], files: [pdf] } })
    expect(screen.getByText('idle')).toBeInTheDocument()
    expect(onFiles).not.toHaveBeenCalled()
  })

  it('adds its listeners once however often it renders, and removes them when it goes', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const { rerender, unmount } = render(<Probe onFiles={() => {}} />)
    const count = () => add.mock.calls.filter(([type]) => type === 'drop').length
    const first = count()
    rerender(<Probe onFiles={() => {}} />)
    rerender(<Probe onFiles={() => {}} />)
    expect(count()).toBe(first)
    const remove = vi.spyOn(window, 'removeEventListener')
    unmount()
    expect(remove.mock.calls.some(([type]) => type === 'drop')).toBe(true)
    add.mockRestore()
    remove.mockRestore()
  })
})
