export function emptyProfile() {
  return {
    full_name: null,
    headline: null,
    summary: null,
    phone: null,
    current_location: null,
    linkedin_url: null,
    github_url: null,
    current_job_title: null,
    total_experience_months: null,
    full_time_experience_months: null,
    internship_experience_months: null,
    skills: [],
    work_experience: [],
    education: [],
    projects: [],
    certifications: [],
    preferred_roles: [],
    preferred_locations: [],
  }
}

const PROFILE_ITEM_COLLECTIONS = ['skills', 'work_experience', 'education', 'projects', 'certifications']
let profileItemKeySequence = 0

function withProfileItemKey(item) {
  if (!item || typeof item !== 'object' || item._ui_key) return item
  profileItemKeySequence += 1
  return { ...item, _ui_key: `profile-item-${profileItemKeySequence}` }
}

export function withProfileItemKeys(profile) {
  const nextProfile = { ...profile }
  for (const field of PROFILE_ITEM_COLLECTIONS) {
    nextProfile[field] = Array.isArray(profile[field]) ? profile[field].map(withProfileItemKey) : []
  }
  return nextProfile
}

const valueOf = (field) => field?.value ?? null
const valuesOf = (items) => (items || []).map((item) => item.value).filter(Boolean)
const namesOf = (items) => (items || []).map((item) => item.name).filter(Boolean)

export function profileFromExtraction(extracted) {
  const data = extracted || {}
  const personal = data.personal_details || {}
  return {
    ...emptyProfile(),
    full_name: valueOf(personal.full_name),
    headline: valueOf(data.headline),
    summary: valueOf(data.professional_summary),
    phone: valueOf(personal.phone),
    current_location: valueOf(personal.location),
    linkedin_url: valueOf(personal.linkedin_url),
    github_url: valueOf(personal.github_url),
    current_job_title: valueOf(data.current_job_title),
    total_experience_months: data.calculated_experience?.total_experience_months?.value ?? null,
    full_time_experience_months: data.calculated_experience?.full_time_experience_months?.value ?? null,
    internship_experience_months: data.calculated_experience?.internship_experience_months?.value ?? null,
    skills: (data.skills || []).map((skill) => ({ name: skill.name, category: skill.category })),
    work_experience: (data.work_experience || []).map((work) => ({
      company: valueOf(work.company),
      title: valueOf(work.title),
      employment_type: valueOf(work.employment_type),
      start_date: valueOf(work.start_date),
      end_date: valueOf(work.end_date),
      is_current: valueOf(work.is_current),
      responsibilities: valuesOf(work.responsibilities),
      technologies: namesOf(work.technologies),
    })),
    education: (data.education || []).map((item) => ({
      institution: valueOf(item.institution),
      degree: valueOf(item.degree),
      specialization: valueOf(item.specialization),
      passing_year: valueOf(item.passing_year),
      grade: valueOf(item.grade),
    })),
    projects: (data.projects || []).map((item) => ({
      name: valueOf(item.name),
      description: valueOf(item.description),
      technologies: namesOf(item.technologies),
      project_url: valueOf(item.project_url),
    })),
    certifications: (data.certifications || []).map((item) => ({
      name: valueOf(item.name),
      issuer: valueOf(item.issuer),
      issue_date: valueOf(item.issue_date),
      expiration_date: valueOf(item.expiration_date),
    })),
    preferred_roles: valuesOf(data.suggested_roles),
  }
}

const stringOrNull = (value) => value.trim() || null
const withoutUiKey = (item) => {
  const savedItem = { ...item }
  delete savedItem._ui_key
  return savedItem
}

export function cleanProfileForSave(profile) {
  return {
    ...profile,
    full_name: stringOrNull(profile.full_name || ''),
    headline: stringOrNull(profile.headline || ''),
    summary: stringOrNull(profile.summary || ''),
    phone: stringOrNull(profile.phone || ''),
    current_location: stringOrNull(profile.current_location || ''),
    current_job_title: stringOrNull(profile.current_job_title || ''),
    skills: profile.skills.filter((item) => item.name.trim()).map((item) => ({ ...withoutUiKey(item), name: item.name.trim() })),
    work_experience: profile.work_experience.filter((item) => item.company || item.title || item.start_date || item.end_date || item.responsibilities.length || item.technologies.length).map(withoutUiKey),
    education: profile.education.filter((item) => item.institution || item.degree || item.specialization || item.passing_year || item.grade).map(withoutUiKey),
    projects: profile.projects.filter((item) => item.name || item.description || item.project_url || item.technologies.length).map(withoutUiKey),
    certifications: profile.certifications.filter((item) => item.name || item.issuer || item.issue_date || item.expiration_date).map(withoutUiKey),
    preferred_roles: profile.preferred_roles.map((value) => value.trim()).filter(Boolean),
    preferred_locations: profile.preferred_locations.map((value) => value.trim()).filter(Boolean),
  }
}
