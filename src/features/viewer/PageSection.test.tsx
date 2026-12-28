import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { PageSection } from './PageSection'

describe('PageSection', () => {
  it('is a heading whose button opens and closes the body', async () => {
    render(
      <PageSection title="Level" meta="Level 2" defaultOpen={false}>
        <p>Body text</p>
      </PageSection>,
    )
    const toggle = screen.getByRole('button', { name: /Level/ })
    expect(screen.getByRole('heading', { level: 3, name: /Level/ })).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Body text')).not.toBeVisible()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Body text')).toBeVisible()
    await userEvent.click(toggle)
    expect(screen.getByText('Body text')).not.toBeVisible()
  })

  it('shows its one-line status in the header', () => {
    render(
      <PageSection title="Flags" meta="3 to check" defaultOpen>
        <p>Body</p>
      </PageSection>,
    )
    expect(screen.getByRole('button', { name: /Flags.*3 to check/ })).toBeInTheDocument()
  })

  it('follows a changing default until the person toggles it', async () => {
    const { rerender } = render(
      <PageSection title="Flags" defaultOpen={false}>
        <p>Body</p>
      </PageSection>,
    )
    const toggle = screen.getByRole('button', { name: /Flags/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    rerender(
      <PageSection title="Flags" defaultOpen>
        <p>Body</p>
      </PageSection>,
    )
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(toggle) // the person closes it
    rerender(
      <PageSection title="Flags" defaultOpen={false}>
        <p>Body</p>
      </PageSection>,
    )
    rerender(
      <PageSection title="Flags" defaultOpen>
        <p>Body</p>
      </PageSection>,
    )
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('leaves opening and closing to a parent that controls it', async () => {
    const onToggle = vi.fn()
    const section = (open: boolean) => (
      <PageSection title="Flags" open={open} onToggle={onToggle}>
        <p>Body</p>
      </PageSection>
    )
    const { rerender } = render(section(false))
    const toggle = screen.getByRole('button', { name: /Flags/ })
    await userEvent.click(toggle)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    rerender(section(true))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Body')).toBeVisible()
  })

  it('keeps the body mounted while closed, so typing in a form survives', async () => {
    render(
      <PageSection title="Level" defaultOpen>
        <input aria-label="Level name" />
      </PageSection>,
    )
    await userEvent.type(screen.getByLabelText('Level name'), 'Roof')
    await userEvent.click(screen.getByRole('button', { name: /Level/ }))
    await userEvent.click(screen.getByRole('button', { name: /Level/ }))
    expect(screen.getByLabelText('Level name')).toHaveValue('Roof')
  })
})
