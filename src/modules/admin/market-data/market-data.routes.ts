import { Router } from "express";
import rateLimit from "express-rate-limit";
import { validate } from "../../../middleware/validate";
import {
  assetSearchQuerySchema,
  calendarSourceInputSchema,
  instrumentInputSchema,
  marketIdParamsSchema,
  marketKindParamsSchema,
  newsSourceInputSchema,
  pairResolveQuerySchema,
  providerInputSchema,
  syncKindParamsSchema
} from "./market-data.validation";
import {
  createCalendarSourceController,
  createInstrumentController,
  createNewsSourceController,
  createProviderController,
  deleteMarketRecordController,
  getMarketDataConfigController,
  resolvePairController,
  searchAssetsController,
  syncMarketDataController,
  testProviderController,
  updateCalendarSourceController,
  updateInstrumentController,
  updateNewsSourceController,
  updateProviderController
} from "./market-data.controller";

const router = Router();

const providerTestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many provider tests. Try again later." }
});

const syncLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many sync requests. Try again later." }
});

const assetSearchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many asset searches. Slow down." }
});

router.get("/config", getMarketDataConfigController);
router.get("/assets/search", assetSearchLimiter, validate(assetSearchQuerySchema, "query"), searchAssetsController);
router.get("/assets/resolve-pair", assetSearchLimiter, validate(pairResolveQuerySchema, "query"), resolvePairController);

router.post("/providers/:id/test", providerTestLimiter, validate(marketIdParamsSchema, "params"), testProviderController);
router.post("/providers", validate(providerInputSchema), createProviderController);
router.patch("/providers/:id", validate(marketIdParamsSchema, "params"), validate(providerInputSchema), updateProviderController);

router.post("/instruments", validate(instrumentInputSchema), createInstrumentController);
router.patch("/instruments/:id", validate(marketIdParamsSchema, "params"), validate(instrumentInputSchema), updateInstrumentController);

router.post("/news-sources", validate(newsSourceInputSchema), createNewsSourceController);
router.patch("/news-sources/:id", validate(marketIdParamsSchema, "params"), validate(newsSourceInputSchema), updateNewsSourceController);

router.post("/calendar-sources", validate(calendarSourceInputSchema), createCalendarSourceController);
router.patch("/calendar-sources/:id", validate(marketIdParamsSchema, "params"), validate(calendarSourceInputSchema), updateCalendarSourceController);

router.delete("/:kind/:id", validate(marketKindParamsSchema, "params"), deleteMarketRecordController);
router.post("/sync/:kind", syncLimiter, validate(syncKindParamsSchema, "params"), syncMarketDataController);

export default router;
