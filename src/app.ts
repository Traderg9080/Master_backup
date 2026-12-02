import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { allowedOrigins } from "./config/env";
import { apiRateLimiter } from "./middleware/rate-limit";
import adminRoutes from "./modules/admin";
import userAuthRoutes from "./modules/user/auth/auth.routes";
import userTraderPassportRoutes from "./modules/user/trader-passport/trader-passport.routes";
import userProfileRoutes from "./modules/user/profile/profile.routes";
import userCreditsRoutes from "./modules/user/credits/credits.routes";
import userAiRoutes from "./modules/user/ai/user-ai.routes";
import userRecommendationRoutes from "./modules/user/recommendations/user-recommendations.routes";
import { requireAdmin, requireUser } from "./middleware/auth";
import userMarketNewsRoutes from "./modules/user/market-news/market-news.routes";
import userMarketCalendarRoutes from "./modules/user/market-calendar/market-calendar.routes";
import userMarketDataRoutes from "./modules/user/market-data/user-market-data.routes";
import userSavedAnalysisRoutes from "./modules/user/saved-analysis/saved-analysis.routes";
import userJournalRoutes from "./modules/user/journal/journal.routes";
import userPriceAlertsRoutes from "./modules/user/price-alerts/price-alerts.routes"; // TWAI_PRICE_ALERTS_API
import userPollsRoutes from "./modules/user/polls/polls.routes";
import userSubscriptionsRoutes from "./modules/user/subscriptions/user-subscriptions.routes";
import userNotificationsRoutes from "./modules/user/notifications/notifications.routes";
import userSupportRoutes from "./modules/user/support/support.routes";
import userBrokerCatalogRoutes from "./modules/user/brokers/user-brokers.routes";
import userPropFirmCatalogRoutes from "./modules/user/prop-firms/user-prop-firms.routes";
import { errorHandler, notFound } from "./middleware/errors";
import { prisma } from "./lib/prisma";
import { createAdminSalesRouter, createPublicSalesRouter } from "./modules/sales/trader-world-sales.routes";

const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet());
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error("Origin is not allowed by CORS"));
  },
  credentials: true
}));

app.use(express.json({ limit: "35mb", verify: (req, _res, buffer) => { (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buffer); } }));
app.use(express.urlencoded({ extended: false, limit: "2mb" }));
app.use(cookieParser());
app.use(apiRateLimiter);

app.get("/health", (_req, res) => {
  res.json({ success: true, status: "ok", service: "traderworld-admin-backend", runtime: "typescript" });
});


// Shared backend: separate namespaces for USER and ADMIN authorization.
app.use("/api/user/auth", userAuthRoutes);
app.use("/api/user/trader-passport", userTraderPassportRoutes);
app.use("/api/user/profile", userProfileRoutes);
app.use("/api/user/credits", userCreditsRoutes);
app.use("/api/user/ai", requireUser, userAiRoutes);
app.use("/api/user/recommendations", requireUser, userRecommendationRoutes);
// Compatibility alias when User Frontend NEXT_PUBLIC_API_URL ends with /api.
app.use("/api/ai", requireUser, userAiRoutes);
app.use("/api/user/market-news", userMarketNewsRoutes);
app.use("/api/user/market-calendar", userMarketCalendarRoutes);
app.use("/api/user/market-data", userMarketDataRoutes);
app.use("/api/user/saved-analysis", userSavedAnalysisRoutes);
app.use("/api/user/journal", userJournalRoutes);
app.use("/api/user/alerts", userPriceAlertsRoutes); // TWAI_PRICE_ALERTS_API
app.use("/api/user/subscriptions", userSubscriptionsRoutes);
app.use("/api/user/notifications", userNotificationsRoutes);
app.use("/api/user/support", requireUser, userSupportRoutes);
app.use("/api/user/brokers", requireUser, userBrokerCatalogRoutes);
app.use("/api/user/prop-firms", requireUser, userPropFirmCatalogRoutes);
app.use("/api/user/polls", requireUser, userPollsRoutes); // TWAI_POLLING_API
app.use("/api/user/subscriptions", requireUser, userSubscriptionsRoutes); // TWAI_USER_SUBSCRIPTION_ACCESS
// Public pricing/contact + admin Sales & Leads. Must be mounted BEFORE the catch-all /api admin router.
app.use("/api/public", createPublicSalesRouter(prisma));
app.use("/api/admin/sales", createAdminSalesRouter(prisma, requireAdmin));
app.use("/api", adminRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;



