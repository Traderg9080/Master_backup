import { Router } from "express";
import authRoutes from "./auth/auth.routes";
import cryptoPaymentsRoutes from "./crypto-payments/crypto-payments.routes";
import subscriptionsRoutes from "./subscriptions/subscriptions.routes";
import creditsRoutes from "./credits/credits.routes";
import knowledgeBaseRoutes from "./knowledge-base/knowledge-base.routes";
import marketDataRoutes from "./market-data/market-data.routes";
import aiToolsRoutes from "./ai-tools/ai-tools.routes";
import propFirmsRoutes from "./prop-firms/prop-firms.routes";
import brokersRoutes from "./brokers/brokers.routes";
import usersRoutes from "./users/users.routes";
import traderPassportRoutes from "./trader-passport/trader-passport.routes";
import pollingRoutes from "./polling/polling.routes";
import reportsRoutes from "./reports/reports.routes";
import supportRoutes from "./support/support.routes";
import { requireAdmin } from "../../middleware/auth";
import recordsRoutes from "../../routes/records.routes";
import uploadsRoutes from "../../routes/uploads.routes";

const router = Router();

router.use("/auth", authRoutes);
router.use("/admin/crypto-payments", requireAdmin, cryptoPaymentsRoutes);
router.use("/admin/subscriptions", requireAdmin, subscriptionsRoutes);
router.use("/admin/credits", requireAdmin, creditsRoutes);
router.use("/admin/knowledge-base", requireAdmin, knowledgeBaseRoutes);
router.use("/admin/market-data", requireAdmin, marketDataRoutes);
router.use("/admin/ai", requireAdmin, aiToolsRoutes);
router.use("/admin/prop-firms", propFirmsRoutes);
router.use("/admin/brokers", requireAdmin, brokersRoutes);
router.use("/admin/users", requireAdmin, usersRoutes);
router.use("/admin/trader-passport", requireAdmin, traderPassportRoutes);
router.use("/admin/polling", requireAdmin, pollingRoutes); // TWAI_POLLING_ADMIN_API
router.use("/admin/reports", requireAdmin, reportsRoutes);
router.use("/admin/support", requireAdmin, supportRoutes);
router.use("/admin/records", requireAdmin, recordsRoutes);
router.use("/admin", requireAdmin, uploadsRoutes);

export default router;

