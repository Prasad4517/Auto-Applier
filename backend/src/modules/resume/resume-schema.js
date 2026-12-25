'use strict';

const { z } = require('zod');

const sourceSchema = z.literal('explicit').nullable();
const scalarField = z.object({
  value: z.string().nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  evidence: z.string().nullable(),
  source: sourceSchema,
});
const yearField = z.object({
  value: z.number().int().min(1900).max(2100).nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  evidence: z.string().nullable(),
  source: sourceSchema,
});
const booleanField = z.object({
  value: z.boolean().nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  evidence: z.string().nullable(),
  source: sourceSchema,
});
const categorySchema = z.enum(['programming_language', 'framework', 'database', 'cloud', 'tool', 'other']);
const employmentTypeSchema = z.enum(['full_time', 'part_time', 'contract', 'internship', 'unknown']);
const skillSchema = z.object({
  name: z.string(),
  category: categorySchema,
  confidence: z.number().min(0).max(1),
  evidence: z.string(),
  source: z.literal('explicit'),
});
const evidenceItemSchema = z.object({
  value: z.string(),
  confidence: z.number().min(0).max(1),
  evidence: z.string(),
  source: z.literal('explicit'),
});
const suggestedRoleSchema = z.object({
  value: z.string(),
  confidence: z.number().min(0).max(1),
  evidence: z.string(),
  source: z.literal('inferred'),
});
const employmentTypeField = z.object({
  value: employmentTypeSchema.nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  evidence: z.string().nullable(),
  source: sourceSchema,
});

const resumeExtractionSchema = z.object({
  personal_details: z.object({
    full_name: scalarField,
    email: scalarField,
    phone: scalarField,
    location: scalarField,
    linkedin_url: scalarField,
    github_url: scalarField,
    portfolio_url: scalarField,
  }),
  headline: scalarField,
  professional_summary: scalarField,
  current_job_title: scalarField,
  skills: z.array(skillSchema),
  work_experience: z.array(z.object({
    company: scalarField,
    title: scalarField,
    employment_type: employmentTypeField,
    start_date: scalarField,
    end_date: scalarField,
    is_current: booleanField,
    responsibilities: z.array(evidenceItemSchema),
    technologies: z.array(skillSchema),
  })),
  education: z.array(z.object({
    institution: scalarField,
    degree: scalarField,
    specialization: scalarField,
    passing_year: yearField,
    grade: scalarField,
  })),
  projects: z.array(z.object({
    name: scalarField,
    description: scalarField,
    project_url: scalarField,
    technologies: z.array(skillSchema),
  })),
  certifications: z.array(z.object({
    name: scalarField,
    issuer: scalarField,
    issue_date: scalarField,
    expiration_date: scalarField,
  })),
  preferred_roles: z.array(evidenceItemSchema).default([]),
  preferred_locations: z.array(evidenceItemSchema).default([]),
  suggested_roles: z.array(suggestedRoleSchema),
});

const nullableText = (max) => z.union([z.string().max(max), z.null()]);
const textList = (maxItems, maxLength) => z.array(z.string().max(maxLength)).max(maxItems);
const profileSchema = z.object({
  full_name: nullableText(100),
  headline: nullableText(255),
  summary: nullableText(20000),
  phone: nullableText(30),
  current_location: nullableText(255),
  linkedin_url: nullableText(1000).default(null),
  github_url: nullableText(1000).default(null),
  portfolio_url: nullableText(1000).default(null),
  current_job_title: nullableText(255),
  skills: z.array(z.object({
    name: z.string().min(1).max(100),
    category: nullableText(40),
  }).strict()).max(200),
  work_experience: z.array(z.object({
    company: nullableText(255),
    title: nullableText(255),
    employment_type: z.enum(['full_time', 'part_time', 'contract', 'internship', 'unknown']).nullable(),
    start_date: nullableText(7),
    end_date: nullableText(7),
    is_current: z.boolean().nullable(),
    responsibilities: textList(100, 2000),
    technologies: textList(100, 100),
  }).strict()).max(100),
  education: z.array(z.object({
    institution: nullableText(255),
    degree: nullableText(255),
    specialization: nullableText(255),
    passing_year: z.number().int().min(1900).max(2100).nullable(),
    grade: nullableText(100),
  }).strict()).max(100),
  projects: z.array(z.object({
    name: nullableText(255),
    description: nullableText(4000),
    technologies: textList(100, 100),
    project_url: nullableText(1000),
  }).strict()).max(100),
  certifications: z.array(z.object({
    name: nullableText(255),
    issuer: nullableText(255),
    issue_date: nullableText(20),
    expiration_date: nullableText(20),
  }).strict()).max(100),
  preferred_roles: textList(100, 255),
  preferred_locations: textList(100, 255),
}).strict();

module.exports = {
  booleanField,
  employmentTypeSchema,
  evidenceItemSchema,
  profileSchema,
  resumeExtractionSchema,
  scalarField,
  skillSchema,
};
