import { ArrowRight, BriefcaseBusiness, ChevronDown, ExternalLink, FileText, LoaderCircle, Mail, Search } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { useAuth } from '../auth/useAuth'
import OpportunityFilters from '../components/OpportunityFilters'
import OpportunityPagination from '../components/OpportunityPagination'
import OpportunitySourceFooter from '../components/OpportunitySourceFooter'
import SourceEvidenceDetails from '../components/SourceEvidenceDetails'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspaceSectionTabs from '../components/WorkspaceSectionTabs'
import { formatShortDate, listText, locationLabel, matchLabel, safeHttpUrl } from '../utils/opportunity-display'

const DEFAULT_JOB_FILTERS = { match: 'all', experience: 'all', application: 'all', freshness: 'all', risk: 'all', location: 'all', source: 'all', sort: 'best' }

function formatExperience(minimum, maximum) {
  const hasMinimum = Number.isInteger(minimum)
  const hasMaximum = Number.isInteger(maximum)
  if (!hasMinimum && !hasMaximum) return 'Experience not listed'
  const years = (months) => months < 12 ? `${months} months` : `${Number.isInteger(months / 12) ? months / 12 : (months / 12).toFixed(1)} years`
  const min = hasMinimum ? `${years(minimum)}+` : null
  const max = hasMaximum ? years(maximum) : null
  if (min && max) return `${min} to ${max}`
  return min || `Up to ${max}`
}

function matchDimensionLabel(dimension) {
  return ({ skills: 'Skills', experience: 'Experience', role: 'Role', location: 'Location', education: 'Education', passing_year: 'Passing year' })[dimension] || dimension.replaceAll('_', ' ')
}

function matchStatusLabel(status) {
  return ({ matched: 'matched', partial: 'partial', mismatch: 'mismatch', unknown: 'unknown' })[status] || status
}

function eligibilityLabel(match) {
  if (match?.eligibility_status === 'ineligible') return 'Strict criteria not met'
  if (match?.eligibility_status === 'unknown') return 'Not enough profile data'
  if (match?.eligibility_status === 'partially_eligible') return 'Partial match'
  return matchLabel(match?.match_score)
}

function JobsContent({ initialApplication }) {
  const { user, signOut } = useAuth()
  const requestId = useRef(0)
  const requestedPage = useRef(1)
  const [result, setResult] = useState(null)
  const [search, setSearch] = useState('')
  const [submittedSearch, setSubmittedSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [filters, setFilters] = useState(() => ({ ...DEFAULT_JOB_FILTERS, application: initialApplication }))
  const [importOpen, setImportOpen] = useState(false)
  const [importMode, setImportMode] = useState('text')
  const [importUrl, setImportUrl] = useState('')
  const [importText, setImportText] = useState('')
  const [importBusy, setImportBusy] = useState(false)
  const [importMessage, setImportMessage] = useState('')
  const [importError, setImportError] = useState('')

  const load = useCallback(async (query = '', page = 1, selectedFilters = DEFAULT_JOB_FILTERS) => {
    const currentRequest = ++requestId.current
    requestedPage.current = page
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const nextResult = await discoveryApi.jobs({ q: query, ...selectedFilters, applicationMethod: selectedFilters.application, page, limit: 20 })
      if (currentRequest === requestId.current) setResult(nextResult)
    } catch (requestError) {
      if (currentRequest === requestId.current) setError(requestError.message || 'Could not load matched jobs.')
    } finally {
      if (currentRequest === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const initialFilters = { ...DEFAULT_JOB_FILTERS, application: initialApplication }
    const timer = window.setTimeout(() => { void load('', 1, initialFilters) }, 0)
    return () => {
      window.clearTimeout(timer)
      requestId.current += 1
    }
  }, [initialApplication, load])

  const jobs = Array.isArray(result?.jobs) ? result.jobs : []
  const filteredJobs = jobs
  const hasActiveFilters = submittedSearch.length > 0 || Object.entries(filters).some(([key, value]) => value !== (key === 'sort' ? 'best' : 'all'))
  const filterLocations = result?.filterOptions?.locations || []
  const filterSources = result?.filterOptions?.sources || []

  function updateFilter(key, value) {
    const next = { ...filters, [key]: value }
    setFilters(next)
    void load(submittedSearch, 1, next)
  }

  function resetFilters() {
    setFilters(DEFAULT_JOB_FILTERS)
    void load(submittedSearch, 1, DEFAULT_JOB_FILTERS)
  }

  async function handleSearch(event) {
    event.preventDefault()
    const query = search.trim()
    setSubmittedSearch(query)
    setFilters(DEFAULT_JOB_FILTERS)
    await load(query, 1, DEFAULT_JOB_FILTERS)
  }

  async function handleSignOut() {
    try { await signOut() } catch (requestError) { setSignOutError(requestError.message) }
  }

  async function handleImport(event) {
    event.preventDefault()
    setImportBusy(true)
    setImportError('')
    setImportMessage('')
    try {
      const submitted = importMode === 'url' ? { url: importUrl.trim() } : { text: importText.trim() }
      const response = await discoveryApi.importJob(submitted)
      setImportMessage(response.review_required
        ? 'Saved as unverified. It will not appear as a verified match; import a reviewed source URL when you have one.'
        : 'Imported from the approved source and added to matching jobs.')
      setImportUrl('')
      setImportText('')
      if (!response.review_required) await load(submittedSearch, 1, filters)
    } catch (requestError) {
      setImportError(requestError.message || 'Could not import this job post.')
    } finally {
      setImportBusy(false)
    }
  }

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/jobs" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content opportunity-page" tabIndex="-1">
        <div className="workspace-title-row">
          <div><span className="eyebrow eyebrow--green"><BriefcaseBusiness size={14} /> DISCOVERED JOBS</span><h1>Jobs matched to your profile</h1><p>Review jobs with an explicit HR email or continue to the employer’s career portal.</p></div>
          <Link className="secondary-button" to="/profile">Update matching profile <ArrowRight size={15} /></Link>
        </div>
        <WorkspaceSectionTabs label="Opportunity type" active="/jobs" items={[{ to: '/jobs', label: 'Job opportunities' }, { to: '/walk-in-drives', label: 'Walk-in drives' }]} />

        <section className="job-import-panel" aria-labelledby="job-import-heading">
          <div className="job-import-heading">
            <div><h2 id="job-import-heading">Have a job post to add?</h2><p>Import an approved-source link or paste a post. Pasted text stays under review until it can be verified.</p></div>
            <button className="secondary-button" type="button" aria-expanded={importOpen} aria-controls="job-import-form" onClick={() => { setImportOpen((open) => !open); setImportError(''); setImportMessage('') }}>{importOpen ? 'Close import' : 'Import a job post'}</button>
          </div>
          {importOpen && <form id="job-import-form" className="job-import-form" onSubmit={handleImport}>
            <label className="profile-field"><span>Import method</span><select value={importMode} disabled={importBusy} onChange={(event) => { setImportMode(event.target.value); setImportError(''); setImportMessage('') }}><option value="text">Paste job post text</option><option value="url">Approved source URL</option></select></label>
            {importMode === 'url' ? <label className="profile-field"><span>Job post URL</span><input type="url" required maxLength={2048} placeholder="https://approved.example/careers/job" value={importUrl} disabled={importBusy} onChange={(event) => setImportUrl(event.target.value)} /></label> : <label className="profile-field"><span>Job post text</span><textarea required minLength={80} maxLength={100000} rows={7} placeholder="Paste the job title, employer, description, and application instructions." value={importText} disabled={importBusy} onChange={(event) => setImportText(event.target.value)} /></label>}
            {importError && <p className="job-import-feedback job-import-feedback--error" role="alert">{importError}</p>}
            {importMessage && <p className="job-import-feedback" role="status">{importMessage}</p>}
            <div className="job-import-actions"><button className="primary-button" type="submit" disabled={importBusy}>{importBusy ? <LoaderCircle size={15} className="spin" /> : null}{importBusy ? 'Importing…' : 'Submit job post'}</button></div>
          </form>}
        </section>

        <form className="opportunity-search" onSubmit={handleSearch} role="search">
          <Search size={17} aria-hidden="true" />
          <input aria-label="Search jobs" placeholder="Search role, company, or location" value={search} onChange={(event) => setSearch(event.target.value)} />
          <button className="secondary-button" type="submit" disabled={loading}>{loading ? <LoaderCircle size={15} className="spin" /> : null}Search</button>
        </form>

        {!loading && <OpportunityFilters mode="jobs" values={filters} onChange={updateFilter} onReset={resetFilters} resultsCount={result?.total || 0} locations={filterLocations} sources={filterSources} />}

        {loading ? (
          <div className="opportunity-skeleton-list" aria-label="Loading matched jobs" aria-busy="true"><span /><span /><span /></div>
        ) : error && jobs.length === 0 ? (
          <div className="opportunity-empty"><BriefcaseBusiness size={24} /><h2>Jobs could not be loaded</h2><p>Retry the search to check for current matching opportunities.</p><button className="secondary-button" type="button" onClick={() => load(submittedSearch, requestedPage.current, filters)}>Retry search</button></div>
        ) : result?.profileRequired ? (
          <div className="opportunity-empty"><FileText size={24} /><h2>Confirm your candidate profile first</h2><p>Job matching uses confirmed skills, work history, experience and preferred locations.</p><Link className="primary-button" to="/resume">Review your resume <ArrowRight size={15} /></Link></div>
        ) : jobs.length === 0 ? (
          result?.total > 0 ? <div className="opportunity-empty"><Search size={24} /><h2>No qualifying jobs on this page</h2><p>These source records did not meet your current profile match threshold. Check another result page or update your profile.</p><Link className="secondary-button" to="/profile">Review matching profile <ArrowRight size={15} /></Link></div> : hasActiveFilters ? <div className="opportunity-empty"><Search size={24} /><h2>No jobs match this search</h2><p>Try a different search or clear filters to see other matching jobs.</p><button className="secondary-button" type="button" onClick={() => { setSearch(''); setSubmittedSearch(''); setFilters(DEFAULT_JOB_FILTERS); void load('', 1, DEFAULT_JOB_FILTERS) }}>Clear search and filters</button></div> : <div className="opportunity-empty"><BriefcaseBusiness size={24} /><h2>No matching jobs yet</h2><p>Discovery adds email applications and employer career portal listings as permitted sources are scanned.</p><Link className="secondary-button" to="/walk-in-drives">Browse walk-in drives <ArrowRight size={15} /></Link></div>
        ) : filteredJobs.length === 0 ? (
          <div className="opportunity-empty"><Search size={24} /><h2>No jobs match these filters</h2><p>Clear the filters or try a different search.</p><button className="secondary-button" type="button" onClick={resetFilters}>Clear filters</button></div>
        ) : (
          <div className="opportunity-list">
            {filteredJobs.map((job) => {
              const score = Number.isFinite(job.match?.match_score) ? job.match.match_score : null
              const matchedSkills = Array.isArray(job.match?.matched_skills) ? job.match.matched_skills : []
              const matchComponents = Array.isArray(job.match?.components) ? job.match.components : []
              const matchUncertainties = Array.isArray(job.match?.uncertainties) ? job.match.uncertainties : []
              const strictFailures = Array.isArray(job.match?.strict_failures) ? job.match.strict_failures : []
              const matchNotes = matchComponents.filter((item) => item.note && item.status !== 'unknown').map((item) => item.note)
              const applicationUrl = safeHttpUrl(job.application_url || job.source_url)
              const emailApplication = job.application_method === 'email' && Boolean(job.hr_email)
              const chips = [
                Number.isInteger(job.experience_min_months) || Number.isInteger(job.experience_max_months) ? formatExperience(job.experience_min_months, job.experience_max_months) : null,
                job.salary_text,
                job.employment_type,
                job.work_mode,
                job.posted_at ? `Posted ${formatShortDate(job.posted_at)}` : null,
                job.freshness ? `${job.freshness.status === 'fresh' ? 'Fresh' : job.freshness.status === 'recent' ? 'Recent' : job.freshness.status === 'old' ? 'Older' : 'Date unknown'}${job.freshness.confidence === 'date_only' ? ' · date only' : ''}` : null,
              ].filter(Boolean)
              return (
                <article className="opportunity-card opportunity-card--job" key={job.id}>
                  <div className="opportunity-card-summary">
                    <div className="opportunity-role"><span className="opportunity-company">{job.company_name}</span><h2>{job.title}</h2><p>{locationLabel(job)}</p></div>
                    <div className={`opportunity-match ${job.match?.eligibility_status === 'partially_eligible' ? 'opportunity-match--partial' : ''}${job.match?.eligibility_status === 'ineligible' ? ' opportunity-match--ineligible' : ''}${job.match?.eligibility_status === 'unknown' ? ' opportunity-match--unknown' : ''}`} aria-label={`${eligibilityLabel(job.match)}${score === null ? '' : `, ${score}% score`}`}><span>{eligibilityLabel(job.match)}</span><strong>{score === null ? 'N/A' : `${score}%`}</strong><small>profile match score</small></div>
                  </div>
                  {chips.length > 0 && <div className="opportunity-chip-row">{chips.map((chip, index) => <span className="opportunity-chip" key={`${index}-${chip}`}>{chip}</span>)}</div>}
                  <div className="opportunity-chip-row" aria-label="Risk and duplicate review status">
                    <span className={`verification-badge verification-badge--${job.risk_status === 'blocked' ? 'failed' : job.risk_status === 'review_required' ? 'review' : 'confirmed'}`}>{job.risk_status === 'clear' ? 'No risk flags' : job.risk_status === 'blocked' ? 'Application blocked by risk signal' : 'Risk review required'}</span>
                    {job.possible_duplicate && <span className="verification-badge verification-badge--review">Possible duplicate under admin review</span>}
                    {job.confirmed_duplicate && <span className="verification-badge verification-badge--review">Same opening as another discovered post</span>}
                  </div>
                  {Array.isArray(job.risk_flags) && job.risk_flags.length > 0 && <p className="opportunity-note">Risk signals: {job.risk_flags.map((flag) => flag.replaceAll('_', ' ').toLowerCase()).join(', ')}. These signals are conservative indicators and need source review.</p>}
                  <div className="opportunity-match-reason">
                    <span>PROFILE MATCH</span>
                    <p>{matchedSkills.length > 0 ? `Matches ${matchedSkills.slice(0, 5).join(', ')}${matchedSkills.length > 5 ? ` +${matchedSkills.length - 5} more` : ''}` : 'Based on confirmed profile information.'}</p>
                    <p className="match-coverage">Evidence coverage: {Number.isFinite(job.match?.coverage_score) ? `${job.match.coverage_score}%` : 'unknown'}. The match score uses dimensions with confirmed data.</p>
                    {matchComponents.length > 0 && <div className="match-breakdown" aria-label="Match dimension breakdown">{matchComponents.map((item) => <span className={`match-component match-component--${item.status}`} key={item.dimension} title={item.note || `${matchDimensionLabel(item.dimension)} ${matchStatusLabel(item.status)}`}>{matchDimensionLabel(item.dimension)}: {item.score === null ? 'Unknown' : `${item.score}%`} · {matchStatusLabel(item.status)}</span>)}</div>}
                    {strictFailures.length > 0 && <p className="match-strict-failures"><strong>Strict eligibility:</strong> {strictFailures.join(' ')}</p>}
                    {matchNotes.length > 0 && <p><strong>Dimension notes:</strong> {matchNotes.join(' ')}</p>}
                    {matchUncertainties.length > 0 && <p className="match-uncertainty"><strong>Unknown profile details:</strong> {matchUncertainties.join(' ')}</p>}
                  </div>
                  <details className="opportunity-details">
                    <summary>Role and application details <ChevronDown size={15} /></summary>
                    <div className="opportunity-details-content">
                      {job.description && <p className="opportunity-description">{job.description}</p>}
                      {job.responsibilities?.length > 0 && <p className="opportunity-detail-line"><strong>Role details:</strong> {listText(job.responsibilities)}</p>}
                      {job.preferred_skills?.length > 0 && <p className="opportunity-detail-line"><strong>Preferred skills:</strong> {listText(job.preferred_skills)}</p>}
                      <div className="opportunity-details-grid">
                        <div><span>Application route</span><strong>{emailApplication ? 'Email to HR' : 'Employer career portal'}</strong></div>
                        <div><span>Application email</span><strong>{emailApplication ? job.hr_email : 'Not listed'}</strong></div>
                        <div><span>Employment</span><strong>{job.employment_type || 'Not listed'}</strong></div>
                        <div><span>Work mode</span><strong>{job.work_mode || 'Not listed'}</strong></div>
                        <div><span>Salary</span><strong>{job.salary_text || 'Not listed'}</strong></div>
                        <div><span>Deadline</span><strong>{formatShortDate(job.application_deadline) || 'Not listed'}</strong></div>
                        <div><span>Education</span><strong>{listText(job.requirements?.education) || 'Not listed'}</strong></div>
                      </div>
                    </div>
                  </details>
                  <div className="opportunity-card-actions">
                    {emailApplication ? (
                      <span className="opportunity-note"><Mail size={15} /> Email applications are not available yet. Gmail send access and separate automatic-send consent must be implemented before any message is generated or sent.</span>
                    ) : applicationUrl ? (
                      <a className="primary-button" href={applicationUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open career portal</a>
                    ) : <span className="opportunity-note">Application link not listed</span>}
                  </div>
                  <SourceEvidenceDetails evidence={job.field_evidence} excludeFields={emailApplication ? ['hrEmail', 'hr_email'] : []} />
                  <OpportunitySourceFooter sourceUrl={job.source_url} sourceName={job.source_name} verified={job.verification_status === 'verified_from_source'} lastVerifiedAt={job.last_verified_at} evidence={emailApplication ? job.email_application_evidence : null} label={emailApplication ? 'HR application email instruction found in source text' : 'Employer job listing'} />
                </article>
              )
            })}
          </div>
        )}
        {!loading && result && !result.profileRequired && <OpportunityPagination page={result.page} limit={result.limit} total={result.total} loading={loading} onPageChange={(page) => load(submittedSearch, page, filters)} />}
      </div>
    </main>
  )
}

export default function JobsPage() {
  const [searchParams] = useSearchParams()
  const requestedApplication = searchParams.get('application')
  const initialApplication = requestedApplication === 'email' || requestedApplication === 'website' ? requestedApplication : 'all'
  return <JobsContent key={initialApplication} initialApplication={initialApplication} />
}
