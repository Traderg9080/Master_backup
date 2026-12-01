import { Router, type Request, type RequestHandler, type Response } from "express";
import type { PrismaClient } from "@prisma/client";

/**
 * Trader World AI public pricing/contact and admin Sales & Leads routes.
 *
 * Mount createPublicSalesRouter(prisma) at /api/public.
 * Mount createAdminSalesRouter(prisma, requireAdmin) at /api/admin/sales.
 * `requireAdmin` must verify the authenticated admin session and role.
 */

type AsyncHandler = (request: Request, response: Response) => Promise<unknown>;
const asyncRoute = (handler: AsyncHandler): RequestHandler =>
  (request, response, next) => {
    void handler(request, response).catch(next);
  };

const text = (value: unknown, max = 500) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const nullableText = (value: unknown, max = 500) => {
  const result = text(value, max);
  return result || null;
};
const enumValue = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  typeof value === "string" && options.includes(value as T) ? (value as T) : fallback;
const stringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean))].slice(0, 30)
    : [];
const validDate = (value: unknown) => {
  const date = new Date(String(value ?? ""));
  return Number.isFinite(date.getTime()) ? date : null;
};

const leadStatuses = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"] as const;
const leadSources = ["WEBSITE", "REFERRAL", "SOCIAL", "CAMPAIGN", "SUPPORT", "MANUAL", "OTHER"] as const;
const enquiryChannels = ["EMAIL", "CHAT", "PHONE", "FORM", "SOCIAL", "OTHER"] as const;
const enquiryPriorities = ["LOW", "MEDIUM", "HIGH"] as const;
const enquiryStatuses = ["OPEN", "IN_PROGRESS", "RESOLVED"] as const;
const followUpMethods = ["CALL", "EMAIL", "WHATSAPP", "MEETING", "OTHER"] as const;
const followUpStatuses = ["SCHEDULED", "COMPLETED", "CANCELLED"] as const;

function leadData(body: Record<string, unknown>, partial = false) {
  const data: Record<string, unknown> = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  if (!partial || has("name")) data.name = text(body.name, 100);
  if (!partial || has("email")) data.email = text(body.email, 254).toLowerCase();
  if (has("phone") || !partial) data.phone = text(body.phone, 40);
  if (has("company") || !partial) data.company = text(body.company, 140);
  if (has("country") || !partial) data.country = text(body.country, 80) || "India";
  if (has("source") || !partial) data.source = enumValue(body.source, leadSources, "MANUAL");
  if (has("status") || !partial) data.status = enumValue(body.status, leadStatuses, "NEW");
  if (has("interestedPlan") || !partial) data.interestedPlan = text(body.interestedPlan, 120);
  if (has("estimatedValue") || !partial) {
    const amount = Number(body.estimatedValue ?? 0);
    data.estimatedValue = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  }
  if (has("currency") || !partial) data.currency = enumValue(body.currency, ["INR", "USD"] as const, "INR");
  if (has("owner") || !partial) data.owner = text(body.owner, 100) || "Sales Team";
  if (has("notes") || !partial) data.notes = text(body.notes, 5000);
  if (has("tags") || !partial) data.tags = stringArray(body.tags);
  if (has("lostReason")) data.lostReason = nullableText(body.lostReason, 2000);
  if (has("userId")) data.userId = nullableText(body.userId, 100);
  return data;
}

function enquiryData(body: Record<string, unknown>, partial = false) {
  const data: Record<string, unknown> = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  if (!partial || has("leadId")) data.leadId = text(body.leadId, 100);
  if (!partial || has("subject")) data.subject = text(body.subject, 160);
  if (!partial || has("message")) data.message = text(body.message, 10000);
  if (has("channel") || !partial) data.channel = enumValue(body.channel, enquiryChannels, "FORM");
  if (has("priority") || !partial) data.priority = enumValue(body.priority, enquiryPriorities, "MEDIUM");
  if (has("status") || !partial) data.status = enumValue(body.status, enquiryStatuses, "OPEN");
  if (has("response") || !partial) data.response = text(body.response, 10000);
  return data;
}

function followUpData(body: Record<string, unknown>, partial = false) {
  const data: Record<string, unknown> = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  if (!partial || has("leadId")) data.leadId = text(body.leadId, 100);
  if (!partial || has("title")) data.title = text(body.title, 180);
  if (!partial || has("dueAt")) {
    const dueAt = validDate(body.dueAt);
    if (!dueAt) throw Object.assign(new Error("A valid follow-up due date is required."), { status: 400 });
    data.dueAt = dueAt;
  }
  if (has("method") || !partial) data.method = enumValue(body.method, followUpMethods, "CALL");
  if (has("status") || !partial) {
    const status = enumValue(body.status, followUpStatuses, "SCHEDULED");
    data.status = status;
    data.completedAt = status === "COMPLETED" ? new Date() : null;
  }
  if (has("assignedTo") || !partial) data.assignedTo = text(body.assignedTo, 100) || "Sales Team";
  if (has("outcome") || !partial) data.outcome = text(body.outcome, 5000);
  return data;
}

export function createPublicSalesRouter(prisma: PrismaClient) {
  const router = Router();
  const db = prisma as any;

  // The public landing page only receives plans that an admin has enabled.
  router.get(
    "/subscriptions/plans",
    asyncRoute(async (_request, response) => {
      const plans = await db.subscriptionPlan.findMany({
        where: { enabled: true },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
        select: {
          id: true,
          name: true,
          tier: true,
          description: true,
          price: true,
          currency: true,
          durationDays: true,
          trialDays: true,
          credits: true,
          modules: true,
          features: true,
          featured: true,
          compareAtPrice: true,
          badgeText: true,
          badgeColor: true,
          accentColor: true,
          ctaLabel: true,
          customCategory: true,
          highlightText: true,
          sortOrder: true,
        },
      });
      response.json({ plans });
    }),
  );

  // Public contact submissions become a SalesLead + SalesEnquiry in one transaction.
  router.post(
    "/contact",
    asyncRoute(async (request, response) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      const name = text(body.name, 100);
      const email = text(body.email, 254).toLowerCase();
      const subject = text(body.subject ?? body.topic, 160) || "General enquiry";
      const message = text(body.message, 3000);

      if (name.length < 2) return response.status(400).json({ success: false, message: "Please enter your name." });
      if (!/^\S+@\S+\.\S+$/.test(email)) return response.status(400).json({ success: false, message: "Please enter a valid email address." });
      if (message.length < 10 || message.length > 3000) return response.status(400).json({ success: false, message: "The message must contain 10 to 3,000 characters." });

      const result = await db.$transaction(async (tx: any) => {
        let lead = await tx.salesLead.findFirst({ where: { email } });
        if (lead) {
          lead = await tx.salesLead.update({
            where: { id: lead.id },
            data: { name },
          });
        } else {
          lead = await tx.salesLead.create({
            data: {
              name,
              email,
              phone: "",
              company: "",
              country: text(body.country, 80) || "India",
              source: "WEBSITE",
              status: "NEW",
              interestedPlan: text(body.planName, 120),
              estimatedValue: 0,
              currency: "INR",
              owner: "Sales Team",
              notes: "Created from the public website contact form.",
              tags: ["website", "contact-form"],
            },
          });
        }

        const enquiry = await tx.salesEnquiry.create({
          data: {
            leadId: lead.id,
            subject,
            message,
            channel: "FORM",
            priority: "MEDIUM",
            status: "OPEN",
            response: "",
          },
        });
        return { lead, enquiry };
      });

      response.status(201).json({
        success: true,
        leadId: result.lead.id,
        enquiryId: result.enquiry.id,
        message: "Your enquiry has been received.",
      });
    }),
  );

  return router;
}

export function createAdminSalesRouter(prisma: PrismaClient, requireAdmin: RequestHandler) {
  const router = Router();
  const db = prisma as any;
  router.use(requireAdmin);

  router.get(
    "/config",
    asyncRoute(async (_request, response) => {
      const [leads, enquiries, followUps] = await Promise.all([
        db.salesLead.findMany({ orderBy: { createdAt: "desc" } }),
        db.salesEnquiry.findMany({ orderBy: { receivedAt: "desc" } }),
        db.salesFollowUp.findMany({ orderBy: { dueAt: "asc" } }),
      ]);
      response.json({ leads, enquiries, followUps });
    }),
  );

  router.post(
    "/leads",
    asyncRoute(async (request, response) => {
      const data = leadData((request.body ?? {}) as Record<string, unknown>);
      if (String(data.name ?? "").length < 2) return response.status(400).json({ message: "Lead name is required." });
      const lead = await db.salesLead.create({ data });
      response.status(201).json(lead);
    }),
  );
  router.patch(
    "/leads/:id",
    asyncRoute(async (request, response) => {
      const data = leadData((request.body ?? {}) as Record<string, unknown>, true);
      const lead = await db.salesLead.update({ where: { id: request.params.id }, data });
      response.json(lead);
    }),
  );
  router.post(
    "/leads/:id/outcome",
    asyncRoute(async (request, response) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      const action = text(body.action, 20);
      if (!["WON", "LOST", "REOPEN"].includes(action)) return response.status(400).json({ message: "Invalid lead outcome." });
      if (action !== "REOPEN" && text(body.reason, 2000).length < 8) return response.status(400).json({ message: "Add an outcome reason of at least 8 characters." });
      const lead = await db.salesLead.update({
        where: { id: request.params.id },
        data: {
          status: action === "REOPEN" ? "CONTACTED" : action,
          convertedAt: action === "WON" ? new Date() : null,
          lostReason: action === "LOST" ? text(body.reason, 2000) : null,
        },
      });
      response.json(lead);
    }),
  );

  router.post(
    "/enquiries",
    asyncRoute(async (request, response) => {
      const data = enquiryData((request.body ?? {}) as Record<string, unknown>);
      if (!data.leadId || !data.subject || !data.message) return response.status(400).json({ message: "Lead, subject and message are required." });
      const enquiry = await db.salesEnquiry.create({ data });
      response.status(201).json(enquiry);
    }),
  );
  router.patch(
    "/enquiries/:id",
    asyncRoute(async (request, response) => {
      const data = enquiryData((request.body ?? {}) as Record<string, unknown>, true);
      const enquiry = await db.salesEnquiry.update({ where: { id: request.params.id }, data });
      response.json(enquiry);
    }),
  );

  router.post(
    "/follow-ups",
    asyncRoute(async (request, response) => {
      const data = followUpData((request.body ?? {}) as Record<string, unknown>);
      if (!data.leadId || !data.title) return response.status(400).json({ message: "Lead and follow-up title are required." });
      const followUp = await db.salesFollowUp.create({ data });
      response.status(201).json(followUp);
    }),
  );
  router.patch(
    "/follow-ups/:id",
    asyncRoute(async (request, response) => {
      const data = followUpData((request.body ?? {}) as Record<string, unknown>, true);
      const followUp = await db.salesFollowUp.update({ where: { id: request.params.id }, data });
      response.json(followUp);
    }),
  );

  return router;
}
