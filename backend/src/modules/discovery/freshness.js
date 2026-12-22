'use strict';

const HOUR_MS = 60 * 60 * 1000;

function classifyFreshness(postedAt, precision = 'unknown', now = new Date(), freshHours = 48, recentDays = 7) {
  if (postedAt === null || postedAt === undefined || postedAt === '') {
    return { status: 'unknown', confidence: 'unknown', age_hours_min: null, age_hours_max: null };
  }
  const posted = postedAt instanceof Date ? postedAt : new Date(postedAt);
  const current = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(posted.getTime()) || !Number.isFinite(current.getTime())
      || !Number.isFinite(freshHours) || freshHours < 0 || !Number.isFinite(recentDays) || recentDays < 0) {
    return { status: 'unknown', confidence: 'unknown', age_hours_min: null, age_hours_max: null };
  }
  const recentWindowHours = Math.max(freshHours, recentDays * 24);
  if (!['timestamp', 'day'].includes(precision) || posted.getTime() > current.getTime()) {
    return { status: 'unknown', confidence: 'unknown', age_hours_min: null, age_hours_max: null };
  }

  const earliestAge = Math.max(0, (current.getTime() - posted.getTime()) / HOUR_MS);
  if (precision === 'timestamp') {
    const status = earliestAge <= freshHours ? 'fresh' : earliestAge <= recentWindowHours ? 'recent' : 'old';
    return { status, confidence: 'timestamp', age_hours_min: earliestAge, age_hours_max: earliestAge };
  }

  // A date-only value represents any time in the source's publication day.
  // It is fresh only when every possible time in that day is within the fresh window.
  const possibleNewestAge = Math.max(0, earliestAge - 24);
  const status = earliestAge <= freshHours
    ? 'recent'
    : possibleNewestAge <= recentWindowHours
      ? 'recent'
      : 'old';
  const conservativeStatus = earliestAge <= freshHours && possibleNewestAge <= freshHours ? 'fresh' : status;
  return {
    status: conservativeStatus,
    confidence: 'date_only',
    age_hours_min: possibleNewestAge,
    age_hours_max: earliestAge,
  };
}

module.exports = { classifyFreshness };
