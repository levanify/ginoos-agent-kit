# Market research

This review covers 22 products selected for overlap with private capital, sales execution, relationship management or CRM development. Links lead to the vendor material reviewed. The middle column summarizes published capabilities. The last column is a design recommendation for agent-crm-sdk. This is a representative survey of product pages and developer documentation, not a hands-on evaluation, market ranking or verification of plan entitlements.

## Investment firms and adjacent workflows

| Product and evidence | What the product emphasizes | Decision for the SDK |
|---|---|---|
| Intapp DealCloud · [PE](https://www.intapp.com/private-capital/private-equity/), [deals](https://www.intapp.com/dealcloud/pipeline-deal-management/), [IR](https://www.intapp.com/dealcloud/fundraising-investor-relations/) | Firm relationships, origination, deal workflow, historical outcomes and potential fund commitments | Link intermediaries, targets, funds and investors to separate transactions. Report on source and outcomes across cycles. |
| Affinity · [CRM](https://www.affinity.co/), [network](https://www.affinity.co/product/relationship-intelligence), [API](https://developer.affinity.co/pages/external-api-v2/introduction) | Activity capture, relationship strength, introduction paths and meeting preparation | Preserve participant-level evidence and show why a colleague might help. |
| [4Degrees](https://www.4degrees.ai/) | Deal flow, warm introductions and alerts when contacts change jobs or appear in the news | Preserve dated affiliations. Let users subscribe to changes and review enrichment. |
| [Altvia](https://altvia.com/) | Fundraising, changes in limited partner relationships, analytics and an LP portal | Keep a distinct fundraising record per investor and fund. Link to a secure portal. |
| [Juniper Square](https://www.junipersquare.com/) | Investor CRM, data rooms, onboarding, administration and reporting | Hand off signed commitments to the fund administrator and retain external IDs. |
| [DealRoom](https://dealroom.net/) | M&A pipeline, diligence and integration | Support diligence owners, checklists and links to restricted files. Hand off post-close execution. |
| [Standard Metrics](https://standardmetrics.io/) | Portfolio data collection, documents and performance monitoring | Retain portfolio contacts and dated KPI references. Integrate for detailed reporting. |
| [BlackRock eFront](https://www.efront.com/en) | Alternative investment due diligence, portfolio monitoring and fund accounting | Draw a boundary at the investment decision and ongoing relationship. Import approved financial summaries. |

## Sales and relationship CRMs

| Product and evidence | What the product emphasizes | Decision for the SDK |
|---|---|---|
| Salesforce · [Sales Cloud](https://www.salesforce.com/sales/cloud/), [object model](https://developer.salesforce.com/docs/platform/data-models/guide/sales-cloud-overview.html) | Leads, account teams, opportunity contact roles, activities, products, quotes and forecasts | Separate qualification from opportunity creation. Keep stakeholder roles and historical forecasts per opportunity. |
| [HubSpot Sales Hub](https://www.hubspot.com/products/sales) · [associations API](https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide) | Prospecting, sequences, custom objects and labeled record links | Support typed many-to-many links and enrollments with stop conditions. |
| [Microsoft Dynamics 365 Sales](https://www.microsoft.com/en-us/dynamics-365/products/sales) | Meeting preparation, customer context and opportunity summaries | Return a short, sourced brief before a meeting. Prioritize Microsoft 365 for the investment pilot if confirmed. |
| [Pipedrive](https://www.pipedrive.com/en/products) | Activity-based selling and pipeline management | Surface missing next activities on the board and in the daily queue. |
| [Zoho CRM](https://www.zoho.com/crm/features.html) | Blueprint processes, territories, cadences and forecasting | Validate stage transitions on the server. Add assignment rules and territory reporting later. |
| [Close](https://close.com/) | One inbox for email, calling and SMS alongside the pipeline | Normalize channel, direction and participants. Use providers for delivery. |
| [Copper](https://www.copper.com/) | Gmail integration, pipelines and project workflows | Make inbox linking easy and provide a handoff on close. |
| [folk](https://www.folk.app/) | Contact capture through a browser extension, enrichment and sequences | Offer quick capture and review suggested profile changes before applying them. |
| [Capsule](https://capsulecrm.com/features/) | Tasks, calendar, pipeline milestones, forecasts and projects | Make a user's day usable from one screen, including work unrelated to a deal. |

## Developer platforms and sales tools

| Product and evidence | What the product emphasizes | Decision for the SDK |
|---|---|---|
| Attio · [objects and lists](https://docs.attio.com/docs/objects-and-lists), [webhooks](https://docs.attio.com/rest-api/guides/webhooks) | Records and list entries can have different attributes. Webhooks retry failed deliveries. | Separate durable identity from list membership. Give events stable IDs for deduplication. |
| Twenty · [product](https://twenty.com/), [API](https://docs.twenty.com/developers/extend/api) | Open-source extensibility and schema-derived REST and GraphQL APIs | Expose field definitions and stable keys for typed integrations. Start with HTTP and TypeScript. |
| [EspoCRM](https://www.espocrm.com/features/) | Custom entities, relationships, fields and conditional logic | Ship typed custom fields first, then versioned object definitions if templates prove insufficient. |
| [Gong](https://www.gong.io/) | Intelligence from calls, meetings and emails, coaching and forecasting | Link transcripts to interactions. Turn proposed commitments into reviewable tasks with source passages. |
| [Salesloft](https://www.salesloft.com/) | Cadences, conversation intelligence and opportunity management | Model a cadence separately from a one-off follow-up. Stop on reply, opt-out or closure. |

## What changes the product design

**DealCloud and Salesforce use different units of progress.** An investment team can pass on a company today and invest two rounds later. A sales team can win a new subscription and lose an expansion at the same account. A single status on the company destroys both histories. Use a separate deal per pursuit. Fundraising adds a fund and an investor to that same pattern.

**Affinity and Pipedrive answer complementary questions.** A well-connected team still needs a next action. A task without context forces someone to reconstruct the conversation. Pair every recommended action with a visible source, an accountable owner and a due date. Make this the first screen.

**Attio and Twenty suggest where to allow flexibility.** Start with stable people, organizations, interactions, tasks and deals. Let teams configure fields, lists and stage rules around them. Adding a new pipeline should require configuration. Changing how consent or access works requires reviewed code.

**The opportunity to validate** is whether an agent can reliably maintain this history across tools while letting users inspect, correct and reverse its work. The survey alone cannot establish differentiation or willingness to switch. Compare a timed workflow against each pilot's current CRM before investing in a broader suite.
