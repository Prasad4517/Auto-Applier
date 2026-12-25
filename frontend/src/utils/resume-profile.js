import { CANDIDATE_PROFILE_LINK_FIELDS } from '../constants/resume-constants'

export function emptyProfile() {
  return {
    full_name: null,
    headline: null,
    summary: null,
    phone: null,
    current_location: null,
    ...Object.fromEntries(CANDIDATE_PROFILE_LINK_FIELDS.map((field) => [field, null])),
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
    portfolio_url: valueOf(personal.portfolio_url),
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
    preferred_roles: valuesOf(data.preferred_roles?.length ? data.preferred_roles : data.suggested_roles),
    preferred_locations: valuesOf(data.preferred_locations),
  }
}

const stringOrNull = (value) => typeof value === 'string' && value.trim() ? value.trim() : null
const listOf = (value) => Array.isArray(value) ? value : []
const textValue = (value) => typeof value === 'string' ? value.trim() : ''
export function cleanProfileForSave(profile = {}) {
  profile = profile && typeof profile === 'object' ? profile : {}
  const skills = listOf(profile.skills).filter((item) => textValue(item?.name)).map((item) => ({
    name: textValue(item.name),
    category: textValue(item.category) || 'other',
  }))
  const workExperience = listOf(profile.work_experience).filter((item) => item && (
    textValue(item.company) || textValue(item.title) || textValue(item.start_date) || textValue(item.end_date)
      || listOf(item.responsibilities).some(textValue) || listOf(item.technologies).some(textValue)
  )).map((item) => ({
    company: stringOrNull(item.company),
    title: stringOrNull(item.title),
    employment_type: item.employment_type || null,
    start_date: stringOrNull(item.start_date),
    end_date: stringOrNull(item.end_date),
    is_current: typeof item.is_current === 'boolean' ? item.is_current : null,
    responsibilities: listOf(item.responsibilities).map(textValue).filter(Boolean),
    technologies: listOf(item.technologies).map(textValue).filter(Boolean),
  }))
  const education = listOf(profile.education).filter((item) => item && (
    textValue(item.institution) || textValue(item.degree) || textValue(item.specialization) || item.passing_year || textValue(item.grade)
  )).map((item) => ({
    institution: stringOrNull(item.institution),
    degree: stringOrNull(item.degree),
    specialization: stringOrNull(item.specialization),
    passing_year: item.passing_year ? Number(item.passing_year) : null,
    grade: stringOrNull(item.grade),
  }))
  const projects = listOf(profile.projects).filter((item) => item && (
    textValue(item.name) || textValue(item.description) || textValue(item.project_url) || listOf(item.technologies).some(textValue)
  )).map((item) => ({
    name: stringOrNull(item.name),
    description: stringOrNull(item.description),
    technologies: listOf(item.technologies).map(textValue).filter(Boolean),
    project_url: stringOrNull(item.project_url),
  }))
  const certifications = listOf(profile.certifications).filter((item) => item && (
    textValue(item.name) || textValue(item.issuer) || textValue(item.issue_date) || textValue(item.expiration_date)
  )).map((item) => ({
    name: stringOrNull(item.name),
    issuer: stringOrNull(item.issuer),
    issue_date: stringOrNull(item.issue_date),
    expiration_date: stringOrNull(item.expiration_date),
  }))
  return {
    full_name: stringOrNull(profile.full_name),
    headline: stringOrNull(profile.headline),
    summary: stringOrNull(profile.summary),
    phone: stringOrNull(profile.phone),
    current_location: stringOrNull(profile.current_location),
    ...Object.fromEntries(CANDIDATE_PROFILE_LINK_FIELDS.map((field) => [field, stringOrNull(profile[field])])),
    current_job_title: stringOrNull(profile.current_job_title),
    skills,
    work_experience: workExperience,
    education,
    projects,
    certifications,
    preferred_roles: listOf(profile.preferred_roles).map(textValue).filter(Boolean),
    preferred_locations: listOf(profile.preferred_locations).map(textValue).filter(Boolean),
  }
}
