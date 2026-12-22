import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { MoreMenu } from './MoreMenu'

describe('MoreMenu', () => {
  it('opens from its named button, lists the actions and runs the chosen one', async () => {
    const rename = vi.fn()
    render(<MoreMenu label="Actions for Warehouse" items={[{ label: 'Rename', onSelect: rename }, { label: 'Delete', onSelect: () => {}, danger: true, separated: true }]} />)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Warehouse' }))
    expect(await screen.findAllByRole('menuitem')).toHaveLength(2)
    await userEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    expect(rename).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('does not run an action that is disabled', async () => {
    const onSelect = vi.fn()
    render(<MoreMenu label="Actions" items={[{ label: 'Archive', onSelect, disabled: true }]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(await screen.findByRole('menuitem', { name: 'Archive' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('returns focus to its button after an action, as a menu does', async () => {
    render(<MoreMenu label="Actions" items={[{ label: 'Archive', onSelect: () => {} }]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Actions' })).toHaveFocus())
  })

  it('leaves focus where the action put it when the action moves focus itself (a rename field)', async () => {
    const field = document.createElement('input')
    document.body.append(field)
    render(<MoreMenu label="Actions" items={[{ label: 'Rename', onSelect: () => setTimeout(() => field.focus()), movesFocus: true }]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    await waitFor(() => expect(field).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Actions' })).not.toHaveFocus()
    field.remove()
  })
})
