import { ChevronDown, SlidersHorizontal, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

function SelectFilter({ label, value, onChange, options, id }) {
  return (
    <label className="opportunity-filter-control" htmlFor={id}>
      <span>{label}</span>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  )
}

export default function OpportunityFilters({ mode = 'jobs', values, onChange, locations = [], sources = [], resultsCount = 0, onReset }) {
  const [open, setOpen] = useState(false)
  const dialogRef = useRef(null)
  const filters = [
    ...(mode === 'jobs' ? [{ key: 'match', label: 'Match', options: [
      { value: 'all', label: 'Any match' },
      { value: 'strong', label: 'Strong · 75%+' },
      { value: 'good', label: 'Good · 50-74%' },
      { value: 'possible', label: 'Possible · under 50%' },
    ] }, { key: 'experience', label: 'Experience', options: [
      { value: 'all', label: 'Any range' },
      { value: 'entry', label: 'Up to 1 year' },
      { value: 'early', label: '1 to 3 years' },
      { value: 'mid', label: '3 to 5 years' },
      { value: 'senior', label: '5+ years' },
    ] }, { key: 'application', label: 'Application route', options: [
      { value: 'all', label: 'Email and career portals' },
      { value: 'email', label: 'Email to HR' },
      { value: 'website', label: 'Career portal' },
    ] }, { key: 'freshness', label: 'Post age', options: [
      { value: 'all', label: 'Any post age' },
      { value: 'fresh', label: 'Fresh · within 48 hours' },
      { value: 'recent', label: 'Recent · within 7 days' },
      { value: 'old', label: 'Older than 7 days' },
      { value: 'unknown', label: 'Date unknown' },
    ] }, { key: 'risk', label: 'Risk review', options: [
      { value: 'all', label: 'All risk statuses' },
      { value: 'clear', label: 'No flagged signals' },
      { value: 'review_required', label: 'Needs review' },
      { value: 'blocked', label: 'Blocked by risk signal' },
    ] }] : [{ key: 'verification', label: 'Source check', options: [
      { value: 'all', label: 'All source statuses' },
      { value: 'verified', label: 'Verified only' },
    ] }]),
    { key: 'location', label: 'Location', options: [{ value: 'all', label: 'All locations' }, ...locations.map((location) => ({ value: location, label: location }))] },
    ...(mode === 'jobs' ? [{ key: 'source', label: 'Source', options: [{ value: 'all', label: 'All sources' }, ...sources.map((source) => ({ value: source, label: source }))] }] : []),
    { key: 'sort', label: 'Sort', options: mode === 'drives' ? [
      { value: 'soonest', label: 'Soonest first' },
      { value: 'newest', label: 'Recently found' },
    ] : [
      { value: 'best', label: 'Best match' },
      { value: 'newest', label: 'Recently posted' },
    ] },
  ]
  const defaultSort = mode === 'drives' ? 'soonest' : 'best'
  const activeCount = Object.entries(values).filter(([key, value]) => key === 'sort' ? value !== defaultSort : value !== 'all').length

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  const controls = (prefix) => filters.map((filter) => (
    <SelectFilter key={filter.key} id={`${prefix}-${filter.key}`} label={filter.label} value={values[filter.key]} options={filter.options} onChange={(value) => onChange(filter.key, value)} />
  ))

  return (
    <section className="opportunity-filters" aria-label="Filter opportunities">
      <div className="opportunity-filter-desktop">{controls('desktop-filter')}</div>
      <button className="opportunity-filter-trigger" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}><SlidersHorizontal size={16} /><span>Filters</span>{activeCount > 0 && <small>{activeCount}</small>}<ChevronDown size={15} /></button>
      <dialog ref={dialogRef} className="opportunity-filter-sheet" aria-labelledby="opportunity-filter-heading" onClose={() => setOpen(false)}>
        <div className="opportunity-filter-sheet-heading"><div><span className="eyebrow eyebrow--green">REFINE RESULTS</span><h2 id="opportunity-filter-heading">Filters and sort</h2></div><button className="icon-action-button" type="button" aria-label="Close filters" onClick={() => setOpen(false)}><X size={17} /></button></div>
        <div className="opportunity-filter-sheet-controls">{controls('sheet-filter')}</div>
        <div className="opportunity-filter-sheet-actions">{activeCount > 0 && <button className="text-button" type="button" onClick={onReset}>Clear filters</button>}<button className="primary-button" type="button" onClick={() => setOpen(false)}>Show {resultsCount} {resultsCount === 1 ? 'result' : 'results'}</button></div>
      </dialog>
    </section>
  )
}
