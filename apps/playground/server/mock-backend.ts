// Mock Hyperswitch backend: minimal v1 API for the SDK, backed by fixtures recorded by capture.ts.
import express from "express";

import { backendPaths, registerApiRoutes } from "./mock-backend/routes/mock-api-routes.ts";
import { registerPageRoutes } from "./mock-backend/routes/mock-page-routes.ts";
import { fail } from "./mock-backend/mock-responses.ts";
import { loadScenarios } from "./mock-backend/mock-store.ts";

export { MOCK_PROFILE_ID, MOCK_PUBLISHABLE_KEY, MOCK_SECRET_KEY } from "./playground-constants.ts";

const router = express.Router();
registerApiRoutes(router);
registerPageRoutes(router);
router.use(backendPaths, (req, res) => {
  fail(res, 404, "IR_02", "Unrecognized request URL");
});

export function mockBackend(): express.Router {
  loadScenarios();
  return router;
}
