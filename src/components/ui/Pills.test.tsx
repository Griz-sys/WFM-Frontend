import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Pills } from './Pills'

const items = [
  { key: 'all', label: 'All', count: 12 },
  { key: 'look', label: 'Needs a look', count: 3 },
  { key: 'clear', label: 'All clear' },
] as const

describe('Pills', () => {
  it('is a group of buttons named by its label, with the chosen one pressed', () => {
    render(<Pills label="Show projects" items={items} value="look" onChange={() => {}} />)
    const group = screen.getByRole('group', { name: 'Show projects' })
    expect(group).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Needs a look 3' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'All 12' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('leaves the count out when there is none yet', () => {
    render(<Pills label="Show projects" items={items} value="all" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'All clear' })).toBeInTheDocument()
  })

  it('draws an icon before the label without changing the button’s name', () => {
    render(<Pills label="Show members" items={[{ key: 'look', label: 'Needs a look', count: 3, icon: 'warn' }]} value="look" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Needs a look 3' }).querySelector('svg')).toBeInTheDocument()
  })

  it('can show only the icon, the label staying the name and the tooltip', () => {
    render(
      <Pills
        label="Show members"
        items={[
          { key: 'look', label: 'Needs a look', count: 3, icon: 'warn', hideLabel: true },
          { key: 'all', label: 'All', count: 12 },
        ]}
        value="all"
        onChange={() => {}}
      />,
    )
    const look = screen.getByRole('button', { name: 'Needs a look 3' })
    expect(look).toHaveAttribute('title', 'Needs a look')
    expect(look.querySelector('svg')).toBeInTheDocument()
    expect(look.querySelector('.visually-hidden')).toHaveTextContent('Needs a look')
    const all = screen.getByRole('button', { name: 'All 12' })
    expect(all).not.toHaveAttribute('title')
    expect(all.querySelector('.visually-hidden')).not.toBeInTheDocument()
  })

  it('gives the key of the one clicked', async () => {
    const onChange = vi.fn()
    render(<Pills label="Show projects" items={items} value="all" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'All clear' }))
    expect(onChange).toHaveBeenCalledWith('clear')
  })
})
