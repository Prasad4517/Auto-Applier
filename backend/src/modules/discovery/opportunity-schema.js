'use strict';

const { z } = require('zod');

const textFact = () => z.object({
  value: z.string().nullable(),
  evidence: z.string().nullable(),
});

const numberFact = () => z.object({
  value: z.number().int().min(0).max(2100).nullable(),
  evidence: z.string().nullable(),
});

const experienceFact = () => z.object({
  value: z.number().int().min(0).max(1200).nullable(),
  evidence: z.string().nullable(),
});

const booleanFact = () => z.object({
  value: z.boolean(),
  evidence: z.string().nullable(),
});

const textFacts = () => z.array(textFact());

const opportunityExtractionSchema = z.object({
  opportunityType: z.enum(['email_job', 'job_posting', 'walkin_drive', 'irrelevant']),
  isHiring: booleanFact(),
  isCancelled: booleanFact(),
  title: textFact(),
  companyName: textFact(),
  summary: z.string().nullable(),
  city: textFact(),
  state: textFact(),
  country: textFact(),
  requiredSkills: textFacts(),
  preferredSkills: textFacts(),
  responsibilities: textFacts(),
  education: textFacts(),
  passingYears: z.array(numberFact()),
  graduationYearsAreStrict: booleanFact(),
  experienceMinMonths: experienceFact(),
  experienceMaxMonths: experienceFact(),
  experienceMinIsStrict: booleanFact(),
  experienceMaxIsStrict: booleanFact(),
  employmentType: textFact(),
  workMode: textFact(),
  salaryText: textFact(),
  applicationMethod: z.enum(['email', 'website', 'unknown']),
  hrEmail: textFact(),
  applicationUrl: textFact(),
  deadline: textFact(),
  postedAt: textFact(),
  joiningPreference: textFact(),
  driveDate: textFact(),
  reportingStartTime: textFact(),
  reportingEndTime: textFact(),
  venueAddress: textFact(),
  documentsRequired: textFacts(),
  interviewRounds: textFacts(),
  registrationUrl: textFact(),
  registrationDeadline: textFact(),
  contactEmail: textFact(),
});

function strictJsonSchema(schema) {
  const jsonSchema = z.toJSONSchema(schema, { target: 'draft-7' });
  delete jsonSchema.$schema;
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'object' && node.properties) {
      node.additionalProperties = false;
      node.required = Object.keys(node.properties);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(jsonSchema);
  return jsonSchema;
}

module.exports = { opportunityExtractionSchema, strictJsonSchema };
