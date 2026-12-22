import { useState } from 'react'

import type { AbmTotals, AbmTypeGroup } from '../../api/types'
import { Icon } from '../../components/ui/Icon'
import { feetInches } from './format'

const TYPE_LABELS: Record<AbmTypeGroup['type'], string> = { beam: 'Beam', column: 'Column', brace: 'Brace', joist: 'Joist' }

const number = (value: string | number, digits: number) =>
  Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })

/** The ABM as the estimator reads it: one row per section and type, with a total row. Members
 *  that need a look count like any other until they are saved or deleted. */
export function AbmSummaryTable({ totals }: { totals: AbmTotals }) {
  const [query, setQuery] = useState('')
  const rows = totals.groups_by_type.filter((g) => g.designation.toLowerCase().includes(query.trim().toLowerCase()))
  const quantity = rows.reduce((n, g) => n + g.quantity, 0)
  const tons = rows.reduce((n, g) => n + (g.weight ? Number(g.weight.short_tons) : 0), 0)
  const needsLook = totals.needs_look.entries

  return (
    <section className="abm-summary-table" aria-label="ABM by section and type">
      <div className="abm-summary-table__bar">
        <label className="search-field">
          <Icon name="search" size={16} />
          <input
            className="input"
            type="search"
            aria-label="Search section"
            placeholder="Search section"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {needsLook > 0 && (
          <p className="abm-summary-table__look" role="status">
            <Icon name="warn" size={16} />
            {needsLook.toLocaleString()} {needsLook === 1 ? 'entry needs' : 'entries need'} a look (counted here as they are)
          </p>
        )}
      </div>
      <div className="abm__table">
        <table className="table table--compact">
          <caption className="visually-hidden">The ABM by section and type</caption>
          <thead>
            <tr>
              <th scope="col">Section</th>
              <th scope="col">Type</th>
              <th scope="col" className="num">
                Quantity
              </th>
              <th scope="col" className="num">
                Total length
              </th>
              <th scope="col" className="num">
                Unit weight (lb/ft)
              </th>
              <th scope="col" className="num">
                Weight (tons)
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => (
              <tr key={`${g.designation}:${g.type}`}>
                <th scope="row">{g.designation || 'No section'}</th>
                <td>
                  <span className="abm-type">
                    <Icon name={g.type === 'column' ? 'column' : 'beam'} size={16} />
                    {TYPE_LABELS[g.type]}
                  </span>
                </td>
                <td className="num">{g.quantity.toLocaleString()}</td>
                <td className="num">{feetInches(g.total_length_mm) ?? '—'}</td>
                <td className="num">{g.unit_weight_lb_per_ft ? number(g.unit_weight_lb_per_ft, 1) : '—'}</td>
                <td className="num">{g.weight ? number(g.weight.short_tons, 2) : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  {query ? 'No section matches.' : 'Nothing in the ABM yet.'}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td />
              <td className="num">{quantity.toLocaleString()}</td>
              <td />
              <td />
              <td className="num">{number(tons, 2)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}
