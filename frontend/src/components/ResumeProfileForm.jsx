import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react'
import { withProfileItemKeys } from '../utils/resume-profile'

function Field({ label, value, onChange, placeholder, type = 'text', ...props }) {
  return (
    <label className="profile-field">
      <span>{label}</span>
      <input type={type} value={value ?? ''} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} {...props} />
    </label>
  )
}

function Area({ label, value, onChange, placeholder, rows = 3 }) {
  return (
    <label className="profile-field profile-field--wide">
      <span>{label}</span>
      <textarea rows={rows} value={value ?? ''} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}

function parseLines(value) {
  return value.split(/[\n,]/).map((part) => part.trim()).filter(Boolean)
}

function formatExperience(months) {
  if (!Number.isInteger(months) || months < 0) return 'Unknown'
  const years = Math.floor(months / 12)
  const remainingMonths = months % 12
  const parts = []
  if (years) parts.push(`${years} ${years === 1 ? 'year' : 'years'}`)
  if (remainingMonths || !years) parts.push(`${remainingMonths} ${remainingMonths === 1 ? 'month' : 'months'}`)
  return parts.join(' ')
}

function CollectionHeading({ title, count, onAdd, addLabel }) {
  return (
    <div className="profile-section-heading">
      <div><h3>{title}</h3><span>{count} {count === 1 ? 'item' : 'items'}</span></div>
      <button className="small-add-button" type="button" onClick={onAdd}><Plus size={15} /> {addLabel}</button>
    </div>
  )
}

function RemoveButton({ onClick, label }) {
  return <button className="remove-item-button" type="button" onClick={onClick} aria-label={label}><Trash2 size={16} /></button>
}

function ReorderButtons({ onMoveUp, onMoveDown, first, last, label }) {
  return <span className="profile-reorder-actions"><button type="button" onClick={onMoveUp} disabled={first} aria-label={`Move ${label} up`}><ChevronUp size={15} /></button><button type="button" onClick={onMoveDown} disabled={last} aria-label={`Move ${label} down`}><ChevronDown size={15} /></button></span>
}

export default function ResumeProfileForm({ profile, onChange, onSubmit, submitting, disabled = false, submitLabel, error, success, extraActions, readOnlyExperience = false, stickyActions = false, hasUnsavedChanges = true }) {
  const set = (field, value) => onChange(withProfileItemKeys({ ...profile, [field]: value }))
  const setItem = (field, index, patch) => {
    const currentItem = profile[field][index]
    const updatedItem = { ...currentItem, ...patch }
    set(field, profile[field].map((item, itemIndex) => itemIndex === index ? updatedItem : item))
  }
  const removeItem = (field, index) => set(field, profile[field].filter((_, itemIndex) => itemIndex !== index))
  const moveItem = (field, index, direction) => {
    const destination = index + direction
    if (destination < 0 || destination >= profile[field].length) return
    const items = [...profile[field]]
    ;[items[index], items[destination]] = [items[destination], items[index]]
    set(field, items)
  }

  return (
    <form className="profile-editor" onSubmit={onSubmit}>
      <nav className="profile-section-nav" aria-label="Profile sections">
        {[['candidate', 'Candidate'], ['skills', 'Skills'], ['experience', 'Experience'], ['education', 'Education'], ['projects', 'Projects'], ['certifications', 'Certifications'], ['preferences', 'Preferences']].map(([id, label]) => <a key={id} href={`#profile-section-${id}`}>{label}</a>)}
      </nav>
      <fieldset className="profile-editor-fields" disabled={submitting || disabled}>
      <section className="profile-form-section" id="profile-section-candidate" tabIndex="-1">
        <div className="profile-section-heading"><div><h3>Candidate details</h3><span>Missing information can stay blank.</span></div></div>
        <div className="profile-form-grid">
          <Field label="Full name" value={profile.full_name} onChange={(value) => set('full_name', value)} />
          <Field label="Phone" value={profile.phone} onChange={(value) => set('phone', value)} />
          <Field label="Current job title" value={profile.current_job_title} onChange={(value) => set('current_job_title', value)} />
          <Field label="Current location" value={profile.current_location} onChange={(value) => set('current_location', value)} />
          <Field label="LinkedIn profile URL" type="url" value={profile.linkedin_url} onChange={(value) => set('linkedin_url', value)} placeholder="https://www.linkedin.com/in/your-profile" />
          <Field label="GitHub profile URL" type="url" value={profile.github_url} onChange={(value) => set('github_url', value)} placeholder="https://github.com/your-username" />
          <Field label="Portfolio or personal website" type="url" value={profile.portfolio_url} onChange={(value) => set('portfolio_url', value)} placeholder="https://your-portfolio.com" />
          <Field label="Professional headline" value={profile.headline} onChange={(value) => set('headline', value)} />
          <Area label="Professional summary" value={profile.summary} onChange={(value) => set('summary', value)} rows={4} />
        </div>
        <div className="experience-summary">
          <span>Experience calculated from reviewed employment dates</span>
          <strong>{formatExperience(profile.total_experience_months)} total professional experience</strong>
          <small>Full-time: {formatExperience(profile.full_time_experience_months)} · Internships: {formatExperience(profile.internship_experience_months)}</small>
          {readOnlyExperience && <small>Experience totals update after you save the profile.</small>}
        </div>
      </section>

      <section className="profile-form-section" id="profile-section-skills" tabIndex="-1">
        <CollectionHeading title="Skills" count={profile.skills.length} addLabel="Add skill" onAdd={() => set('skills', [...profile.skills, { name: '', category: 'other' }])} />
        {profile.skills.length === 0 && <p className="empty-collection">No skills added. Add the skills you want matching to use.</p>}
        <div className="profile-item-list">
          {profile.skills.map((skill, index) => (
            <div className="profile-item-card profile-item-card--skill" key={skill._ui_key || `skill-${index}`}>
              <Field label="Skill" value={skill.name} onChange={(value) => setItem('skills', index, { name: value })} />
              <label className="profile-field"><span>Category</span><select value={skill.category || 'other'} onChange={(event) => setItem('skills', index, { category: event.target.value })}><option value="programming_language">Programming language</option><option value="framework">Framework</option><option value="database">Database</option><option value="cloud">Cloud</option><option value="tool">Tool</option><option value="other">Other</option></select></label>
              <RemoveButton label="Remove skill" onClick={() => removeItem('skills', index)} />
            </div>
          ))}
        </div>
      </section>

      <section className="profile-form-section" id="profile-section-experience" tabIndex="-1">
        <CollectionHeading title="Work experience" count={profile.work_experience.length} addLabel="Add role" onAdd={() => set('work_experience', [...profile.work_experience, { company: null, title: null, employment_type: 'unknown', start_date: null, end_date: null, is_current: null, responsibilities: [], technologies: [] }])} />
        {profile.work_experience.length === 0 && <p className="empty-collection">No work experience added. Projects and education do not count as employment.</p>}
        <div className="profile-item-list">
          {profile.work_experience.map((work, index) => (
            <details className="profile-item-disclosure" key={work._ui_key || `work-${index}`}>
              <summary><span><strong>{work.title || `Position ${index + 1}`}</strong><small>{work.company || 'Company not listed'} / {[work.start_date, work.is_current ? 'Present' : work.end_date].filter(Boolean).join(' to ') || 'Dates not listed'}</small></span><ChevronDown size={16} /></summary>
              <div className="profile-item-card">
              <div className="profile-item-card-heading"><strong>Position {index + 1}</strong><span className="profile-item-actions"><ReorderButtons label={`position ${index + 1}`} first={index === 0} last={index === profile.work_experience.length - 1} onMoveUp={() => moveItem('work_experience', index, -1)} onMoveDown={() => moveItem('work_experience', index, 1)} /><RemoveButton label={`Remove position ${index + 1}`} onClick={() => removeItem('work_experience', index)} /></span></div>
              <div className="profile-form-grid">
                <Field label="Job title" value={work.title} onChange={(value) => setItem('work_experience', index, { title: value })} />
                <Field label="Company" value={work.company} onChange={(value) => setItem('work_experience', index, { company: value })} />
                <label className="profile-field"><span>Employment type</span><select value={work.employment_type || 'unknown'} onChange={(event) => setItem('work_experience', index, { employment_type: event.target.value })}><option value="unknown">Unknown</option><option value="full_time">Full-time</option><option value="part_time">Part-time</option><option value="contract">Contract</option><option value="internship">Internship</option></select></label>
                <label className="profile-field"><span>Current status</span><select value={work.is_current === true ? 'yes' : work.is_current === false ? 'no' : ''} onChange={(event) => setItem('work_experience', index, { is_current: event.target.value === 'yes' ? true : event.target.value === 'no' ? false : null })}><option value="">Not known</option><option value="yes">Currently here</option><option value="no">Past role</option></select></label>
                <Field label="Start month" type="month" value={work.start_date} onChange={(value) => setItem('work_experience', index, { start_date: value })} />
                <Field label="End month" type="month" value={work.end_date} disabled={work.is_current === true} onChange={(value) => setItem('work_experience', index, { end_date: value || null })} />
                <Area label="Responsibilities" value={(work.responsibilities || []).join('\n')} placeholder="One item per line" onChange={(value) => setItem('work_experience', index, { responsibilities: parseLines(value) })} />
                <Area label="Technologies" value={(work.technologies || []).join(', ')} placeholder="Java, Spring Boot" onChange={(value) => setItem('work_experience', index, { technologies: parseLines(value) })} rows={2} />
              </div>
              </div>
            </details>
          ))}
        </div>
      </section>

      <section className="profile-form-section" id="profile-section-education" tabIndex="-1">
        <CollectionHeading title="Education" count={profile.education.length} addLabel="Add education" onAdd={() => set('education', [...profile.education, { institution: null, degree: null, specialization: null, passing_year: null, grade: null }])} />
        {profile.education.length === 0 && <p className="empty-collection">No education details added.</p>}
        <div className="profile-item-list">
          {profile.education.map((item, index) => (
            <details className="profile-item-disclosure" key={item._ui_key || `education-${index}`}>
              <summary><span><strong>{item.degree || `Education ${index + 1}`}</strong><small>{item.institution || 'Institution not listed'}{item.passing_year ? ` / ${item.passing_year}` : ''}</small></span><ChevronDown size={16} /></summary>
              <div className="profile-item-card">
              <div className="profile-item-card-heading"><strong>Education {index + 1}</strong><span className="profile-item-actions"><ReorderButtons label={`education ${index + 1}`} first={index === 0} last={index === profile.education.length - 1} onMoveUp={() => moveItem('education', index, -1)} onMoveDown={() => moveItem('education', index, 1)} /><RemoveButton label={`Remove education ${index + 1}`} onClick={() => removeItem('education', index)} /></span></div>
              <div className="profile-form-grid">
                <Field label="Institution" value={item.institution} onChange={(value) => setItem('education', index, { institution: value })} />
                <Field label="Degree" value={item.degree} onChange={(value) => setItem('education', index, { degree: value })} />
                <Field label="Specialization" value={item.specialization} onChange={(value) => setItem('education', index, { specialization: value })} />
                <Field label="Passing year" type="number" min="1900" max="2100" value={item.passing_year} onChange={(value) => setItem('education', index, { passing_year: value ? Number(value) : null })} />
                <Field label="Grade" value={item.grade} onChange={(value) => setItem('education', index, { grade: value })} />
              </div>
              </div>
            </details>
          ))}
        </div>
      </section>

      <section className="profile-form-section" id="profile-section-projects" tabIndex="-1">
        <CollectionHeading title="Projects" count={profile.projects.length} addLabel="Add project" onAdd={() => set('projects', [...profile.projects, { name: null, description: null, technologies: [], project_url: null }])} />
        {profile.projects.length === 0 && <p className="empty-collection">No projects added.</p>}
        <div className="profile-item-list">
          {profile.projects.map((item, index) => (
            <div className="profile-item-card" key={item._ui_key || `project-${index}`}>
              <div className="profile-item-card-heading"><strong>Project {index + 1}</strong><RemoveButton label={`Remove project ${index + 1}`} onClick={() => removeItem('projects', index)} /></div>
              <div className="profile-form-grid">
                <Field label="Name" value={item.name} onChange={(value) => setItem('projects', index, { name: value })} />
                <Field label="Project URL" type="url" value={item.project_url} onChange={(value) => setItem('projects', index, { project_url: value })} />
                <Area label="Description" value={item.description} onChange={(value) => setItem('projects', index, { description: value })} />
                <Area label="Technologies" value={(item.technologies || []).join(', ')} placeholder="React, Node.js" onChange={(value) => setItem('projects', index, { technologies: parseLines(value) })} rows={2} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="profile-form-section" id="profile-section-certifications" tabIndex="-1">
        <CollectionHeading title="Certifications" count={profile.certifications.length} addLabel="Add certification" onAdd={() => set('certifications', [...profile.certifications, { name: null, issuer: null, issue_date: null, expiration_date: null }])} />
        {profile.certifications.length === 0 && <p className="empty-collection">No certifications added.</p>}
        <div className="profile-item-list">
          {profile.certifications.map((item, index) => (
            <div className="profile-item-card" key={item._ui_key || `certification-${index}`}>
              <div className="profile-item-card-heading"><strong>Certification {index + 1}</strong><RemoveButton label={`Remove certification ${index + 1}`} onClick={() => removeItem('certifications', index)} /></div>
              <div className="profile-form-grid">
                <Field label="Name" value={item.name} onChange={(value) => setItem('certifications', index, { name: value })} />
                <Field label="Issuer" value={item.issuer} onChange={(value) => setItem('certifications', index, { issuer: value })} />
                <Field label="Issue date" value={item.issue_date} onChange={(value) => setItem('certifications', index, { issue_date: value })} placeholder="2025-05" />
                <Field label="Expiration date" value={item.expiration_date} onChange={(value) => setItem('certifications', index, { expiration_date: value })} placeholder="2028-05" />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="profile-form-section" id="profile-section-preferences" tabIndex="-1">
        <div className="profile-section-heading"><div><h3>Job preferences</h3><span>These preferences are editable before matching uses them.</span></div></div>
        <div className="profile-form-grid">
          <Area label="Preferred roles" value={profile.preferred_roles.join('\n')} placeholder="One role per line" onChange={(value) => set('preferred_roles', parseLines(value))} rows={3} />
          <Area label="Preferred locations" value={profile.preferred_locations.join('\n')} placeholder="One location per line" onChange={(value) => set('preferred_locations', parseLines(value))} rows={3} />
        </div>
      </section>
      </fieldset>

      {error && <div className="inline-message inline-message--error" role="alert">{error}</div>}
      {success && <div className="inline-message inline-message--success" role="status">{success}</div>}
      {extraActions}
      {(!stickyActions || hasUnsavedChanges) && <div className={`profile-form-actions${stickyActions ? ' profile-form-actions--sticky' : ''}`}><button className="primary-button" type="submit" disabled={submitting || disabled}>{submitting ? 'Saving...' : submitLabel}</button></div>}
    </form>
  )
}
