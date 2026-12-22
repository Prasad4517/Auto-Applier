import { ArrowRight, CalendarDays, ExternalLink, MapPin, Search, Users } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { useAuth } from '../auth/useAuth'
import OpportunityFilters from '../components/OpportunityFilters'
import OpportunityPagination from '../components/OpportunityPagination'
import OpportunitySourceFooter from '../components/OpportunitySourceFooter'
import SourceEvidenceDetails from '../components/SourceEvidenceDetails'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspaceSectionTabs from '../components/WorkspaceSectionTabs'
import { listText, locationLabel, safeHttpUrl, walkinDateInfo } from '../utils/opportunity-display'

const DEFAULT_DRIVE_FILTERS = { verification: 'all', location: 'all', sort: 'soonest' }

function dateStatus(daysLeft) {
  if (daysLeft === null) return 'Date not confirmed'
  if (daysLeft < 0) return 'Date has passed'
  if (daysLeft === 0) return 'Today'
  if (daysLeft === 1) return 'Tomorrow'
  return `In ${daysLeft} days`
}

function evidenceFor(drive) {
  const evidence = drive.field_evidence && typeof drive.field_evidence === 'object' ? drive.field_evidence : {}
  const dateEvidence = evidence.driveDate || evidence.drive_date
  const venueEvidence = evidence.venueAddress || evidence.venue_address
  const parts = [
    dateEvidence?.evidence ? `Date: ${dateEvidence.evidence}` : '',
    venueEvidence?.evidence ? `Venue: ${venueEvidence.evidence}` : '',
  ].filter(Boolean)
  return parts.join(' | ') || null
}

function showDate(value) {
  const info = walkinDateInfo(value)
  return info.daysLeft === null ? info.fullDate : `${info.fullDate} (${dateStatus(info.daysLeft)})`
}

function formatTime(value) {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(value || ''))
  if (!match) return value || ''
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return value
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, hour, minute)))
}

export default function WalkinDrivesPage() {
  const { user, signOut } = useAuth()
  const requestId = useRef(0)
  const [drives, setDrives] = useState([])
  const [search, setSearch] = useState('')
  const [submittedSearch, setSubmittedSearch] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [profileRequired, setProfileRequired] = useState(false)
  const [pagination, setPagination] = useState({ page: 1, limit: 30, total: 0 })
  const [filterLocations, setFilterLocations] = useState([])
  const [signOutError, setSignOutError] = useState('')
  const [filters, setFilters] = useState(DEFAULT_DRIVE_FILTERS)

  const load = useCallback(async (query = '', page = 1, selectedFilters = DEFAULT_DRIVE_FILTERS) => {
    const currentRequest = ++requestId.current
    setLoading(true)
    setError('')
    setDrives([])
    setProfileRequired(false)
    try {
      const result = await discoveryApi.walkinDrives({ q: query, ...selectedFilters, page, limit: 30 })
      if (currentRequest !== requestId.current) return
      setDrives(Array.isArray(result?.drives) ? result.drives : [])
      setProfileRequired(Boolean(result?.profileRequired))
      setPagination({ page: result?.page || page, limit: result?.limit || 30, total: result?.total || 0 })
      setFilterLocations(Array.isArray(result?.filterOptions?.locations) ? result.filterOptions.locations : [])
    } catch (requestError) {
      if (currentRequest === requestId.current) setError(requestError.message || 'Could not load walk-in drives.')
    } finally {
      if (currentRequest === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load('', 1, DEFAULT_DRIVE_FILTERS) }, 0)
    return () => {
      window.clearTimeout(timer)
      requestId.current += 1
    }
  }, [load])

  const filteredDrives = drives

  function updateFilter(key, value) {
    const next = { ...filters, [key]: value }
    setFilters(next)
    void load(submittedSearch, 1, next)
  }

  function resetFilters() {
    setFilters(DEFAULT_DRIVE_FILTERS)
    void load(submittedSearch, 1, DEFAULT_DRIVE_FILTERS)
  }

  async function handleSearch(event) {
    event.preventDefault()
    const query = search.trim()
    setSubmittedSearch(query)
    setFilters(DEFAULT_DRIVE_FILTERS)
    await load(query, 1, DEFAULT_DRIVE_FILTERS)
  }

  async function handleSignOut() {
    try { await signOut() } catch (requestError) { setSignOutError(requestError.message) }
  }

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/walk-in-drives" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content opportunity-page" tabIndex="-1">
        <div className="workspace-title-row">
          <div>
            <span className="eyebrow eyebrow--green"><Users size={14} /> WALK-IN AND OFF-CAMPUS</span>
            <h1>Drives across India</h1>
            <p>See upcoming drive dates, experience details and source evidence before you travel.</p>
          </div>
          <Link className="secondary-button" to="/profile">Update matching profile <ArrowRight size={15} /></Link>
        </div>
        <WorkspaceSectionTabs label="Opportunity type" active="/walk-in-drives" items={[{ to: '/jobs', label: 'Job opportunities' }, { to: '/walk-in-drives', label: 'Walk-in drives' }]} />

        <form className="opportunity-search" onSubmit={handleSearch} role="search">
          <Search size={17} aria-hidden="true" />
          <input aria-label="Search walk-in drives" placeholder="Search role, company, or city" value={search} onChange={(event) => setSearch(event.target.value)} />
          <button className="secondary-button" type="submit" disabled={loading}>{loading ? 'Searching...' : 'Search'}</button>
        </form>

        {!loading && <OpportunityFilters mode="drives" values={filters} onChange={updateFilter} onReset={resetFilters} resultsCount={pagination.total} locations={filterLocations} />}

        {loading ? (
          <div className="opportunity-skeleton-list" aria-label="Loading walk-in drives" aria-busy="true"><span /><span /><span /></div>
        ) : error ? (
          <div className="opportunity-empty"><CalendarDays size={24} /><h2>Walk-in drives could not be loaded</h2><p>Retry the search to check for current drive information.</p><button className="secondary-button" type="button" onClick={() => load(submittedSearch, pagination.page, filters)}>Retry search</button></div>
        ) : profileRequired ? (
          <div className="opportunity-empty"><Users size={24} /><h2>Add your confirmed candidate profile</h2><p>We use your confirmed details to find relevant drives. Potentially useful experience mismatches remain visible with their conditions.</p><Link className="primary-button" to="/resume">Review your resume <ArrowRight size={15} /></Link></div>
        ) : drives.length === 0 ? (
          <div className="opportunity-empty"><CalendarDays size={24} /><h2>No matching drives found</h2><p>Discovery adds drive notices when an authorized source is scanned.</p><Link className="secondary-button" to="/jobs">Browse job opportunities <ArrowRight size={15} /></Link></div>
        ) : (
          <div className="opportunity-list">
            {filteredDrives.map((drive) => {
              const verified = drive.verification_status === 'verified_from_source'
              const dateInfo = walkinDateInfo(drive.drive_date)
              const isSoon = dateInfo.daysLeft !== null && dateInfo.daysLeft >= 0 && dateInfo.daysLeft <= 3
              const hasPassed = dateInfo.daysLeft !== null && dateInfo.daysLeft < 0
              const location = locationLabel(drive)
              const experienceProvided = drive.experience_min_months !== null && drive.experience_min_months !== undefined
                || drive.experience_max_months !== null && drive.experience_max_months !== undefined
              const experience = experienceProvided
                ? `${drive.experience_min_months ?? 0} to ${drive.experience_max_months ?? 'unspecified'} months${drive.experience_max_is_strict ? ' (strict maximum)' : ''}`
                : 'Not listed'
              const evidence = evidenceFor(drive)
              const matchScore = Number.isFinite(drive.match?.match_score) ? `${drive.match.match_score}%` : 'Not available'
              const matchNotes = Array.isArray(drive.match?.components)
                ? drive.match.components.filter((item) => item.note && item.status !== 'unknown').map((item) => item.note)
                : []
              const registrationUrl = safeHttpUrl(drive.registration_url)
              return (
                <article className={`opportunity-card opportunity-card--walkin${isSoon ? ' opportunity-card--soon' : ''}${hasPassed ? ' opportunity-card--past' : ''}`} key={drive.id}>
                  <div className="walkin-card-heading">
                    <div className={`walkin-date-anchor${isSoon ? ' walkin-date-anchor--soon' : ''}`} aria-label={dateInfo.fullDate}>
                      <strong>{dateInfo.day}</strong><span>{dateInfo.month}</span>
                    </div>
                    <div className="walkin-title-group">
                      <span className="opportunity-company">{drive.company_name || 'Company not listed'}</span>
                      <h2>{drive.job_title || 'Walk-in opportunity'}</h2>
                      <p><MapPin size={14} /> {location}</p>
                    </div>
                    <span className={`verification-badge ${verified ? 'verification-badge--confirmed' : 'verification-badge--review'}`}>{verified ? 'Source verified' : 'Check source details'}</span>
                  </div>

                  <div className="walkin-key-facts">
                    <div className="walkin-key-fact walkin-key-fact--date"><CalendarDays size={16} /><span><small>Drive date</small><strong>{showDate(drive.drive_date)}</strong></span></div>
                    <div className="walkin-key-fact"><MapPin size={16} /><span><small>Venue</small><strong>{drive.venue_address || 'Venue not confirmed'}</strong></span></div>
                    <div className="walkin-key-fact"><Users size={16} /><span><small>Experience</small><strong>{experience}</strong></span></div>
                  </div>

                  {drive.match && (drive.match.eligibility_status !== 'eligible' || drive.match.coverage_score < 100) && <div className="match-explanation">
                    <p><strong>Match evidence coverage:</strong> {Number.isFinite(drive.match.coverage_score) ? `${drive.match.coverage_score}%` : 'unknown'}. The score uses confirmed profile details.</p>
                    <p><strong>Eligibility:</strong> {drive.match.eligibility_status === 'ineligible' ? 'Strict criteria not met' : drive.match.eligibility_status === 'unknown' ? 'Not enough profile data' : 'Partial match'}.</p>
                    {Array.isArray(drive.match.strict_failures) && drive.match.strict_failures.length > 0 && <p><strong>Strict eligibility:</strong> {drive.match.strict_failures.join(' ')}</p>}
                    {matchNotes.length > 0 && <p><strong>Dimension notes:</strong> {matchNotes.join(' ')}</p>}
                    {Array.isArray(drive.match.uncertainties) && drive.match.uncertainties.length > 0 && <p><strong>Unknown profile details:</strong> {drive.match.uncertainties.join(' ')}</p>}
                    {Array.isArray(drive.match.components) && drive.match.components.length > 0 && <div className="match-breakdown" aria-label="Match dimension breakdown">{drive.match.components.map((item) => <span className={`match-component match-component--${item.status}`} key={item.dimension}>{item.dimension.replaceAll('_', ' ')}: {item.score === null ? 'Unknown' : `${item.score}%`} · {item.status}</span>)}</div>}
                  </div>}
                  <details className="opportunity-details">
                    <summary>Drive and eligibility details <span aria-hidden="true">+</span></summary>
                    <div className="opportunity-details-content">
                      {drive.description && <p className="opportunity-description">{drive.description}</p>}
                      <div className="opportunity-details-grid">
                        <div><span>Reporting time</span><strong>{drive.reporting_start_time ? `${formatTime(drive.reporting_start_time)}${drive.reporting_end_time ? ` to ${formatTime(drive.reporting_end_time)}` : ''}` : 'Not listed'}</strong></div>
                        <div><span>Profile match</span><strong>{matchScore}</strong></div>
                        <div><span>Eligibility</span><strong>{drive.match?.eligibility_status === 'ineligible' ? 'Strict criteria not met' : drive.match?.eligibility_status === 'unknown' ? 'Not enough profile data' : drive.match?.eligibility_status === 'partially_eligible' ? 'Partial match' : 'Eligible'}</strong></div>
                        <div><span>Required skills</span><strong>{listText(drive.required_skills) || 'Not listed'}</strong></div>
                        <div><span>Preferred skills</span><strong>{listText(drive.preferred_skills) || 'Not listed'}</strong></div>
                        <div><span>Work type</span><strong>{[drive.employment_type, drive.work_mode].filter(Boolean).join(' / ') || 'Not listed'}</strong></div>
                        <div><span>Salary</span><strong>{drive.salary_text || 'Not listed'}</strong></div>
                        <div><span>Education</span><strong>{listText(drive.education) || 'Not listed'}</strong></div>
                        <div><span>Passing years</span><strong>{Array.isArray(drive.passing_years) && drive.passing_years.length ? `${drive.passing_years.join(', ')}${drive.graduation_years_are_strict ? ' (strict)' : ''}` : 'Not listed'}</strong></div>
                        <div><span>Documents to carry</span><strong>{listText(drive.documents_required) || 'Not listed'}</strong></div>
                        <div><span>Interview rounds</span><strong>{listText(drive.interview_rounds) || 'Not listed'}</strong></div>
                        <div><span>Registration deadline</span><strong>{drive.registration_deadline ? walkinDateInfo(drive.registration_deadline).fullDate : 'Not listed'}</strong></div>
                        <div><span>Contact</span><strong>{drive.contact_email || 'Not listed'}</strong></div>
                      </div>
                      {drive.responsibilities && <p className="opportunity-detail-line"><strong>Role details:</strong> {listText(drive.responsibilities)}</p>}
                    </div>
                  </details>
                  <div className="opportunity-card-actions">
                    <span className="match-badge">{matchScore} profile match</span>
                    {registrationUrl && <a className="text-link" href={registrationUrl} target="_blank" rel="noopener noreferrer">Registration <ExternalLink size={14} /></a>}
                  </div>
                  {!verified && <p className="opportunity-note">Confirm the date and venue on the original source before travelling. This drive has not been marked as verified.</p>}
                  <SourceEvidenceDetails evidence={drive.field_evidence} excludeFields={['driveDate', 'drive_date', 'venueAddress', 'venue_address']} />
                  <OpportunitySourceFooter sourceUrl={drive.source_url} sourceName={drive.source_name} verified={verified} lastVerifiedAt={drive.last_verified_at} evidence={evidence} label="Drive date and venue evidence from the source page" />
                </article>
              )
            })}
          </div>
        )}
        {!loading && !error && !profileRequired && <OpportunityPagination page={pagination.page} limit={pagination.limit} total={pagination.total} loading={loading} onPageChange={(page) => load(submittedSearch, page, filters)} />}
      </div>
    </main>
  )
}
