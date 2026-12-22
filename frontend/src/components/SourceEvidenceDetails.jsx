function fieldLabel(value) {
  const labels = {
    companyName: 'Company name',
    company_name: 'Company name',
    requiredSkills: 'Required skills',
    required_skills: 'Required skills',
    preferredSkills: 'Preferred skills',
    preferred_skills: 'Preferred skills',
    hrEmail: 'Application email',
    hr_email: 'Application email',
    driveDate: 'Drive date',
    drive_date: 'Drive date',
    venueAddress: 'Venue',
    venue_address: 'Venue',
    passing_years: 'Passing year',
    posted_at: 'Post date',
    experienceMinMonths: 'Minimum experience',
    experienceMaxMonths: 'Maximum experience',
  }
  return labels[value] || String(value).replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase())
}

function displayValue(value) {
  if (value === null || value === undefined || value === '') return ''
  if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join(', ')
  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([key, item]) => !['evidence', 'source_url', 'source_field'].includes(key) && item !== null && item !== undefined && item !== '')
      .map(([key, item]) => `${fieldLabel(key)}: ${displayValue(item)}`)
      .join('; ')
  }
  return String(value)
}

function evidenceRows(fields, excludedFields) {
  const rows = []
  function visit(key, value) {
    const label = fieldLabel(key)
    if (Array.isArray(value)) {
      value.forEach((item) => visit(key, item))
      return
    }
    if (!value || typeof value !== 'object') return
    if (typeof value.evidence === 'string' && value.evidence.trim()) {
      rows.push({ label, value: displayValue(value.value), evidence: value.evidence.trim() })
      return
    }
    Object.entries(value).forEach(([childKey, childValue]) => {
      if (!['source_url', 'source_field'].includes(childKey)) visit(childKey, childValue)
    })
  }
  if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
    Object.entries(fields).filter(([key]) => !excludedFields.has(key)).forEach(([key, value]) => visit(key, value))
  }
  return rows
}

export default function SourceEvidenceDetails({ evidence, excludeFields = [] }) {
  const excludedFields = new Set(excludeFields)
  const rows = evidenceRows(evidence, excludedFields)
  if (rows.length === 0) return null
  const visibleRows = rows.slice(0, 12)

  return (
    <details className="source-evidence-details">
      <summary>Extracted source evidence <span>{rows.length}</span></summary>
      <ul>
        {visibleRows.map((item, index) => (
          <li key={`${item.label}-${index}`}>
            <strong>{item.label}{item.value ? `: ${item.value}` : ''}</strong>
            <blockquote>{item.evidence}</blockquote>
          </li>
        ))}
      </ul>
      {rows.length > visibleRows.length && <small>{rows.length - visibleRows.length} additional evidence items not shown.</small>}
    </details>
  )
}
