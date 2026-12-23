import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildActivitySeries,
  buildDiscoveryDashboardQuery,
  formatDashboardRate,
  getDiscoveryDashboardViewState,
} from '../src/utils/discovery-dashboard.js'

test('dashboard view covers loading, empty, error, unauthorized and populated data', () => {
  assert.equal(getDiscoveryDashboardViewState({ loading: true }), 'loading')
  assert.equal(getDiscoveryDashboardViewState({ error: { status: 403 } }), 'unauthorized')
  assert.equal(getDiscoveryDashboardViewState({ error: new Error('offline') }), 'error')
  assert.equal(getDiscoveryDashboardViewState({}), 'empty')
  assert.equal(getDiscoveryDashboardViewState({ data: { summary: { runCount: 0 } } }), 'empty')
  assert.equal(getDiscoveryDashboardViewState({ data: { summary: { runCount: 2 } } }), 'ready')
})

test('dashboard query filters include custom UTC dates only for custom ranges', () => {
  assert.deepEqual(buildDiscoveryDashboardQuery({ period: '7d', provider: 'tavily' }), {
    period: '7d', provider: 'tavily', sourceType: 'all', status: 'all', page: 1, pageSize: 10,
  })
  assert.deepEqual(buildDiscoveryDashboardQuery({ period: 'custom', from: '2026-12-01', to: '2026-12-24' }, 2, 25), {
    period: 'custom', provider: 'all', sourceType: 'all', status: 'all', page: 2, pageSize: 25,
    from: '2026-12-01', to: '2026-12-24',
  })
})

test('dashboard activity merges providers by UTC day and rate text preserves insufficient samples', () => {
  assert.deepEqual(buildActivitySeries([
    { date: '2026-12-23', newJobs: 2 },
    { date: 'invalid', newJobs: 50 },
    { date: '2026-12-22', newJobs: 3 },
    { date: '2026-12-23', newJobs: 4 },
  ]), [
    { date: '2026-12-22', newJobs: 3 },
    { date: '2026-12-23', newJobs: 6 },
  ])
  assert.equal(formatDashboardRate({ state: 'measured', value: 75 }), '75%')
  assert.equal(formatDashboardRate({ state: 'insufficient_data', value: null }), 'Insufficient data')
})
