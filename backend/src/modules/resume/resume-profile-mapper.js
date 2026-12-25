'use strict';

function valueOf(field) {
  return field?.value ?? null;
}

function valuesOf(items) {
  return (Array.isArray(items) ? items : []).map((item) => item?.value).filter(Boolean);
}

function namesOf(items) {
  return (Array.isArray(items) ? items : []).map((item) => item?.name).filter(Boolean);
}

function profileFromExtraction(extracted) {
  const data = extracted && typeof extracted === 'object' ? extracted : {};
  const personal = data.personal_details || {};
  return {
    full_name: valueOf(personal.full_name),
    headline: valueOf(data.headline),
    summary: valueOf(data.professional_summary),
    phone: valueOf(personal.phone),
    current_location: valueOf(personal.location),
    linkedin_url: valueOf(personal.linkedin_url),
    github_url: valueOf(personal.github_url),
    portfolio_url: valueOf(personal.portfolio_url),
    current_job_title: valueOf(data.current_job_title),
    skills: (Array.isArray(data.skills) ? data.skills : []).map((skill) => ({
      name: skill.name,
      category: skill.category,
    })),
    work_experience: (Array.isArray(data.work_experience) ? data.work_experience : []).map((work) => ({
      company: valueOf(work.company),
      title: valueOf(work.title),
      employment_type: valueOf(work.employment_type),
      start_date: valueOf(work.start_date),
      end_date: valueOf(work.end_date),
      is_current: valueOf(work.is_current),
      responsibilities: valuesOf(work.responsibilities),
      technologies: namesOf(work.technologies),
    })),
    education: (Array.isArray(data.education) ? data.education : []).map((item) => ({
      institution: valueOf(item.institution),
      degree: valueOf(item.degree),
      specialization: valueOf(item.specialization),
      passing_year: valueOf(item.passing_year),
      grade: valueOf(item.grade),
    })),
    projects: (Array.isArray(data.projects) ? data.projects : []).map((item) => ({
      name: valueOf(item.name),
      description: valueOf(item.description),
      technologies: namesOf(item.technologies),
      project_url: valueOf(item.project_url),
    })),
    certifications: (Array.isArray(data.certifications) ? data.certifications : []).map((item) => ({
      name: valueOf(item.name),
      issuer: valueOf(item.issuer),
      issue_date: valueOf(item.issue_date),
      expiration_date: valueOf(item.expiration_date),
    })),
    preferred_roles: valuesOf(data.preferred_roles?.length ? data.preferred_roles : data.suggested_roles),
    preferred_locations: valuesOf(data.preferred_locations),
  };
}

module.exports = { profileFromExtraction };
