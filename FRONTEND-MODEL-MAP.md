# Frontend to Prisma model map

Models were mapped from the frontend services in the uploaded ZIP (`src/services/api/*.service.ts`) and the corresponding admin screen form types.

| Frontend area | Prisma models |
|---|---|
| Users | User |
| Brokers | Broker, BrokerAccountType, BrokerRegulation |
| Prop Firms | PropFirm, PropChallengePlan |
| AI Tools | AiProvider, AiModel, AiPrompt, AiTool, AiLimits, AiUsageLog |
| Subscriptions | SubscriptionPlan, SubscriptionPlanField, ManualSubscriptionRequest, UserSubscription |
| Crypto Payments | CryptoWallet, CryptoPaymentRequest |
| Credits | CreditWallet, CreditTransaction, CreditRewardRule, CreditSettings |
| Market Data | MarketDataProvider, MarketInstrument, MarketNewsSource, MarketCalendarSource |
| Knowledge Base | KnowledgeItem, KnowledgeFaq |
| Sales Leads | SalesLead, SalesEnquiry, SalesFollowUp |
| Trader Passports | TraderPassport |
| Passport Builder | PassportField, PassportSubmission |
| Cross-module infrastructure | AdminRecord, AdminAuditLog |

Enums in `schema.prisma` align with the frontend status and category unions. Some UI values are display strings (for example `OpenAI`, `Day Trading`, `Forex`) and require explicit normalization to Prisma enum values in future route adapters.
