import { ArrowRight, BriefcaseBusiness, ChevronDown, Download, FileText, LoaderCircle, Mail, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { discoveryApi } from '../api/discovery-api'
import { resumeApi } from '../api/resume-api'
import { useAuth } from '../auth/useAuth'
import OpportunityFilters from '../components/OpportunityFilters'
import OpportunitySourceFooter from '../components/OpportunitySourceFooter'
import WorkspaceHeader from '../components/WorkspaceHeader'
import WorkspaceSectionTabs from '../components/WorkspaceSectionTabs'
import { formatShortDate, listText, locationLabel, matchLabel, sourceLabel } from '../utils/opportunity-display'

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

function scoreMatchesFilter(score, filter) {
  if (filter === 'strong') return score >= 75
  if (filter === 'good') return score >= 50 && score < 75
  if (filter === 'possible') return score < 50
  return true
}

function experienceMatchesFilter(job, filter) {
  if (filter === 'all') return true
  const ranges = { entry: [0, 12], early: [12, 36], mid: [36, 60], senior: [60, Number.POSITIVE_INFINITY] }
  const range = ranges[filter]
  if (!range) return true
  const hasMinimum = Number.isInteger(job.experience_min_months)
  const hasMaximum = Number.isInteger(job.experience_max_months)
  if (!hasMinimum && !hasMaximum) return false
  const minimum = hasMinimum ? job.experience_min_months : 0
  const maximum = hasMaximum ? job.experience_max_months : Number.POSITIVE_INFINITY
  return minimum <= range[1] && maximum >= range[0]
}

function mailtoLink(application, recipient) {
  const params = new URLSearchParams({ subject: application.draft_subject || '', body: application.draft_body || '' })
  return `mailto:${recipient}?${params.toString()}`
}

function timestamp(value) {
  const parsed = value ? new Date(value).getTime() : 0
  return Number.isFinite(parsed) ? parsed : 0
}

export default function JobsPage() {
  const { user, signOut } = useAuth()
  const requestId = useRef(0)
  const [result, setResult] = useState(null)
  const [search, setSearch] = useState('')
  const [submittedSearch, setSubmittedSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState(null)
  const [draftJob, setDraftJob] = useState(null)
  const [draftBusy, setDraftBusy] = useState(false)
  const [markingSent, setMarkingSent] = useState(false)
  const [downloadBusy, setDownloadBusy] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const [filters, setFilters] = useState({ match: 'all', experience: 'all', location: 'all', source: 'all', sort: 'best' })

  const load = useCallback(async (query = '') => {
    const currentRequest = ++requestId.current
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const nextResult = await discoveryApi.jobs({ q: query, page: 1, limit: 20 })
      if (currentRequest === requestId.current) setResult(nextResult)
    } catch (requestError) {
      if (currentRequest === requestId.current) setError(requestError.message || 'Could not load matched jobs.')
    } finally {
      if (currentRequest === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load('')
    return () => { requestId.current += 1 }
  }, [load])

  const jobs = useMemo(() => Array.isArray(result?.jobs) ? result.jobs : [], [result])
  const filterLocations = useMemo(() => [...new Set(jobs.map(locationLabel).filter((value) => value !== 'Location not listed'))].sort(), [jobs])
  const filterSources = useMemo(() => [...new Set(jobs.map((job) => sourceLabel(job.source_url, job.source_name)))].sort(), [jobs])
  const filteredJobs = useMemo(() => {
    const filtered = jobs.filter((job) => {
      if (filters.match !== 'all' && !scoreMatchesFilter(job.match?.match_score, filters.match)) return false
      if (!experienceMatchesFilter(job, filters.experience)) return false
      if (filters.location !== 'all' && locationLabel(job) !== filters.location) return false
      if (filters.source !== 'all' && sourceLabel(job.source_url, job.source_name) !== filters.source) return false
      return true
    })
    return filtered.sort((left, right) => filters.sort === 'best'
      ? (right.match?.match_score ?? -1) - (left.match?.match_score ?? -1)
      : timestamp(right.posted_at || right.created_at) - timestamp(left.posted_at || left.created_at))
  }, [filters, jobs])

  function updateFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }))
  }

  function resetFilters() {
    setFilters({ match: 'all', experience: 'all', location: 'all', source: 'all', sort: 'best' })
  }

  async function handleSearch(event) {
    event.preventDefault()
    const query = search.trim()
    setSubmittedSearch(query)
    setFilters({ match: 'all', experience: 'all', location: 'all', source: 'all', sort: 'best' })
    await load(query)
  }

  async function prepareDraft(job) {
    setDraftBusy(true)
    setError('')
    try {
      setDraft(await discoveryApi.createApplicationDraft(job.id))
      setDraftJob(job)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setDraftBusy(false)
    }
  }

  async function downloadResume() {
    if (!draft?.resume_id) return
    setDownloadBusy(true)
    try {
      const blob = await resumeApi.download(draft.resume_id)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'Auto-Applier-resume'
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setDownloadBusy(false)
    }
  }

  async function markSent() {
    if (!draft?.id || markingSent) return
    setMarkingSent(true)
    try {
      await discoveryApi.markApplicationSent(draft.id)
      setDraft(null)
      setDraftJob(null)
      setError('')
      await load(submittedSearch)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setMarkingSent(false)
    }
  }

  async function handleSignOut() {
    try { await signOut() } catch (requestError) { setSignOutError(requestError.message) }
  }

  return (
    <main className="workspace-page">
      <WorkspaceHeader active="/jobs" user={user} signOut={handleSignOut} signOutError={signOutError} />
      <div id="workspace-content" className="workspace-content opportunity-page" tabIndex="-1">
        <div className="workspace-title-row">
          <div><span className="eyebrow eyebrow--green"><BriefcaseBusiness size={14} /> EMAIL APPLICATION JOBS</span><h1>Jobs matched to your profile</h1><p>Only source pages that explicitly connect a recruiter email to applications appear here.</p></div>
          <Link className="secondary-button" to="/profile">Update matching profile <ArrowRight size={15} /></Link>
        </div>
        <WorkspaceSectionTabs label="Opportunity type" active="/jobs" items={[{ to: '/jobs', label: 'Email application jobs' }, { to: '/walk-in-drives', label: 'Walk-in drives' }]} />

        <form className="opportunity-search" onSubmit={handleSearch} role="search">
          <Search size={17} aria-hidden="true" />
          <input aria-label="Search jobs" placeholder="Search role, company, or location" value={search} onChange={(event) => setSearch(event.target.value)} />
          <button className="secondary-button" type="submit" disabled={loading}>{loading ? <LoaderCircle size={15} className="spin" /> : null}Search</button>
        </form>

        {error && jobs.length > 0 && <div className="inline-message inline-message--error" role="alert"><span>{error}</span><button className="inline-retry" type="button" onClick={() => load(submittedSearch)}>Retry search</button></div>}
        {!loading && jobs.length > 0 && <OpportunityFilters mode="jobs" values={filters} onChange={updateFilter} onReset={resetFilters} resultsCount={filteredJobs.length} locations={filterLocations} sources={filterSources} />}

        {draft && draftJob && (
          <section className="application-draft-card" aria-label="Application email draft">
            <div className="draft-heading"><span className="opportunity-icon"><Mail size={18} /></span><div><span className="eyebrow eyebrow--green">REVIEW BEFORE SENDING</span><h2>Email draft for {draftJob.title}</h2></div></div>
            <p><strong>To:</strong> {draftJob.hr_email}</p>
            <p><strong>Subject:</strong> {draft.draft_subject}</p>
            <pre className="application-draft-body">{draft.draft_body}</pre>
            <div className="draft-actions">
              <a className="primary-button" href={mailtoLink(draft, draftJob.hr_email)}><Mail size={15} /> Open in email app</a>
              <button className="secondary-button" type="button" onClick={downloadResume} disabled={downloadBusy}>{downloadBusy ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />} Download resume to attach</button>
              <button className="text-button" type="button" onClick={markSent} disabled={markingSent}>{markingSent ? 'Saving...' : 'I sent this email'}</button>
              <button className="text-button" type="button" onClick={() => { setDraft(null); setDraftJob(null) }} disabled={markingSent}>Close draft</button>
            </div>
            <p className="opportunity-note">Auto-Applier does not send or verify delivery of this email. Check the source, attach your resume, and mark it sent only after your email app confirms the action.</p>
            <OpportunitySourceFooter sourceUrl={draftJob.source_url} sourceName={draftJob.source_name} verified={draftJob.verification_status === 'verified_from_source'} lastVerifiedAt={draftJob.last_verified_at} evidence={draftJob.email_application_evidence} label="HR application email instruction found in source text" />
          </section>
        )}

        {loading ? (
          <div className="opportunity-skeleton-list" aria-label="Loading matched jobs" aria-busy="true"><span /><span /><span /></div>
        ) : error && jobs.length === 0 ? (
          <div className="opportunity-empty"><BriefcaseBusiness size={24} /><h2>Jobs could not be loaded</h2><p>Retry the search to check for current matching opportunities.</p><button className="secondary-button" type="button" onClick={() => load(submittedSearch)}>Retry search</button></div>
        ) : result?.profileRequired ? (
          <div className="opportunity-empty"><FileText size={24} /><h2>Confirm your candidate profile first</h2><p>Job matching uses confirmed skills, work history, experience and preferred locations.</p><Link className="primary-button" to="/resume">Review your resume <ArrowRight size={15} /></Link></div>
        ) : jobs.length === 0 ? (
          <div className="opportunity-empty"><BriefcaseBusiness size={24} /><h2>No matching email jobs yet</h2><p>Discovery adds jobs as it finds source pages with a clearly stated HR application email.</p><Link className="secondary-button" to="/walk-in-drives">Browse walk-in drives <ArrowRight size={15} /></Link></div>
        ) : filteredJobs.length === 0 ? (
          <div className="opportunity-empty"><Search size={24} /><h2>No jobs match these filters</h2><p>Clear the filters to see all matched email application jobs.</p><button className="secondary-button" type="button" onClick={resetFilters}>Clear filters</button></div>
        ) : (
          <div className="opportunity-list">
            {filteredJobs.map((job) => {
              const score = Number.isFinite(job.match?.match_score) ? job.match.match_score : null
              const matchedSkills = Array.isArray(job.match?.matched_skills) ? job.match.matched_skills : []
              const chips = [
                Number.isInteger(job.experience_min_months) || Number.isInteger(job.experience_max_months) ? formatExperience(job.experience_min_months, job.experience_max_months) : null,
                job.salary_text,
                job.employment_type,
                job.work_mode,
                job.posted_at ? `Posted ${formatShortDate(job.posted_at)}` : null,
              ].filter(Boolean)
              return (
                <article className="opportunity-card opportunity-card--job" key={job.id}>
                  <div className="opportunity-card-summary">
                    <div className="opportunity-role"><span className="opportunity-company">{job.company_name}</span><h2>{job.title}</h2><p>{locationLabel(job)}</p></div>
                    <div className={`opportunity-match ${job.match?.eligibility_status === 'partially_eligible' ? 'opportunity-match--partial' : ''}`} aria-label={score === null ? matchLabel(score) : `${matchLabel(score)}, ${score}% profile match`}><span>{matchLabel(score)}</span><strong>{score === null ? 'N/A' : `${score}%`}</strong><small>profile match</small></div>
                  </div>
                  {chips.length > 0 && <div className="opportunity-chip-row">{chips.map((chip, index) => <span className="opportunity-chip" key={`${index}-${chip}`}>{chip}</span>)}</div>}
                  <div className="opportunity-match-reason"><span>PROFILE OVERLAP</span><p>{matchedSkills.length > 0 ? `Matches ${matchedSkills.slice(0, 5).join(', ')}${matchedSkills.length > 5 ? ` +${matchedSkills.length - 5} more` : ''}` : job.match?.explanation || 'Matched using your confirmed profile details.'}</p></div>
                  <details className="opportunity-details">
                    <summary>Role and application details <ChevronDown size={15} /></summary>
                    <div className="opportunity-details-content">
                      {job.description && <p className="opportunity-description">{job.description}</p>}
                      {job.responsibilities?.length > 0 && <p className="opportunity-detail-line"><strong>Role details:</strong> {listText(job.responsibilities)}</p>}
                      {job.preferred_skills?.length > 0 && <p className="opportunity-detail-line"><strong>Preferred skills:</strong> {listText(job.preferred_skills)}</p>}
                      <div className="opportunity-details-grid">
                        <div><span>Application email</span><strong>{job.hr_email || 'Not listed'}</strong></div>
                        <div><span>Employment</span><strong>{job.employment_type || 'Not listed'}</strong></div>
                        <div><span>Work mode</span><strong>{job.work_mode || 'Not listed'}</strong></div>
                        <div><span>Salary</span><strong>{job.salary_text || 'Not listed'}</strong></div>
                        <div><span>Deadline</span><strong>{formatShortDate(job.application_deadline) || 'Not listed'}</strong></div>
                        <div><span>Education</span><strong>{listText(job.requirements?.education) || 'Not listed'}</strong></div>
                      </div>
                    </div>
                  </details>
                  <div className="opportunity-card-actions"><button className="primary-button" type="button" onClick={() => prepareDraft(job)} disabled={draftBusy}>{draftBusy ? <LoaderCircle size={15} className="spin" /> : <Mail size={15} />} Prepare application email</button></div>
                  <OpportunitySourceFooter sourceUrl={job.source_url} sourceName={job.source_name} verified={job.verification_status === 'verified_from_source'} lastVerifiedAt={job.last_verified_at} evidence={job.email_application_evidence} label="HR application email instruction found in source text" />
                </article>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}
