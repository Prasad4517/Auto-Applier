'use strict';

const AppError = require('../../errors/app-error');
const settings = require('../../config/discovery-settings');
const { createDiscoveryDashboardService } = require('./discovery-dashboard-service');

function createDiscoveryDashboardController({ service = createDiscoveryDashboardService(), adminEmail = settings.adminEmail } = {}) {
  function assertAdmin(request) {
    const email = String(request.auth?.user?.email || '').trim().toLowerCase();
    if (!adminEmail || email !== adminEmail) {
      throw new AppError(403, 'DISCOVERY_ADMIN_REQUIRED', 'Only the configured discovery administrator can view discovery analytics.');
    }
  }

  async function handle(method, request, response, next) {
    try {
      assertAdmin(request);
      const data = await method(request);
      response.set('Cache-Control', 'private, no-store');
      return response.status(200).json({ data });
    } catch (error) {
      return next(error);
    }
  }

  return {
    dashboard: (request, response, next) => handle(() => service.getDashboard(request.query), request, response, next),
    runs: (request, response, next) => handle(() => service.getRuns(request.query), request, response, next),
    runDetail: (request, response, next) => handle(() => service.getRunDetail(request.params.runId), request, response, next),
    providers: (request, response, next) => handle(() => service.getProviderPerformance(service.parseDashboardFilters(request.query)), request, response, next),
    queries: (request, response, next) => handle(() => service.getQueryPerformance(service.parseDashboardFilters(request.query)), request, response, next),
    coverage: (request, response, next) => handle(() => service.getCoverageMetrics(request.query), request, response, next),
    health: (request, response, next) => handle(() => service.getHealthMetrics(), request, response, next),
  };
}

const controller = createDiscoveryDashboardController();

module.exports = { createDiscoveryDashboardController, ...controller };
