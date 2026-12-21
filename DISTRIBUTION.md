# Distribution — draft only
Messaging follows POSITIONING.md §12 (developer: "Stop rebuilding financial data infrastructure. Integrate keldrin."; trust: "Don't just trust the data. Verify it."; agent: "Verified financial intelligence, accessible to autonomous agents.") and the transparency rules in §15.

Primary acquisition: teams building Base stock applications. Discover public projects, inspect their stated needs and docs, identify a concrete integration use case. Ask developers about required event fields, latency and missing coverage. No auto DMs/comments/mentions, spam or unsolicited bulk contact. Founder approves every external action. Follow Orric's voice and Soundshuman approach only with approved samples/skill; do not copy personal credentials or private data.

Public evidence desk: verified records, citations, correction history, coverage and limitations, API quickstart, actual metrics. Draft daily material-event summary only when meaningful; weekly shiplog, integration tutorial and changelog. Distinguish test/demo metrics from customer usage. Do not imply Base/Coinbase endorsement.

Suggested outreach draft: “Saw you're building [specific product] around stocks on Base. I'm working on Keldrin, the verified record for tokenized stocks on Base (NAV history, corporate actions, market data, each with its proof). Which event data are you currently having to collect yourselves? Happy to share a sample if useful.” Founder reviews and sends.

Targets (goals not claims): 10 relevant builder conversations, 3 external test integrations, at least one repeat consumer; measure real paid x402 requests if useful. Record objections, integration friction and decisions.


## Listing tags (usage channels, 21 Dec)
When a listing is next updated (each update needs its own founder yes), give it its own tagged link so /usage can show which listing brings users. Tags are lowercase words and dashes; anyone can copy a link, so a tag is a strong hint, not proof. Tags on GET /v1 links undercount (CDN-cached answers never reach the log); MCP calls are always counted.

| Listing | MCP link | API link |
|---|---|---|
| Official MCP Registry | https://usekeldrin.co/mcp?ref=mcp-registry | — |
| Bankr Skills | https://usekeldrin.co/mcp?ref=bankr-skills | https://usekeldrin.co/v1/...?ref=bankr-skills |
| Diel Cloud skill packs | — | https://usekeldrin.co/v1/...?ref=diel-cloud |
| Agent402 | https://usekeldrin.co/mcp?ref=agent402 | — |
| Agentic Market | — (the /x402/ routes already show as their own channel) | — |
| npm (`npx keldrin`) | — (the package's own User-Agent already shows as "npm package") | — |
| A project you talk to | https://usekeldrin.co/mcp?ref=project-name | ?client=project-name |
