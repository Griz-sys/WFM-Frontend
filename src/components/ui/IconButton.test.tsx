import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { IconButton, IconLink } from './IconButton'

describe('IconButton', () => {
  it('is named by its label, which is also its tip, and is a plain button by default', async () => {
    const onClick = vi.fn()
    render(<IconButton icon="close" label="Close member details" onClick={onClick} />)
    const button = screen.getByRole('button', { name: 'Close member details' })
    expect(button).toHaveAttribute('type', 'button')
    expect(button).toHaveAttribute('data-tip', 'Close member details')
    await userEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('says whether it is on, when it is a toggle', () => {
    const { rerender } = render(<IconButton icon="close" label="Labels" pressed={false} />)
    expect(screen.getByRole('button', { name: 'Labels' })).toHaveAttribute('aria-pressed', 'false')
    rerender(<IconButton icon="close" label="Labels" pressed />)
    expect(screen.getByRole('button', { name: 'Labels' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('does not say anything about being pressed when it is not a toggle', () => {
    render(<IconButton icon="close" label="Close" />)
    expect(screen.getByRole('button', { name: 'Close' })).not.toHaveAttribute('aria-pressed')
  })
})

describe('IconLink', () => {
  it('is a link with the same name and tip', () => {
    render(
      <MemoryRouter>
        <IconLink icon="close" label="Back to project" to="/projects/p" />
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: 'Back to project' })
    expect(link).toHaveAttribute('href', '/projects/p')
    expect(link).toHaveAttribute('data-tip', 'Back to project')
  })
})
