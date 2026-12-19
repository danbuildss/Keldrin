# keldrin skill pack for Aeon

Five read-only skills that let an [Aeon](https://github.com/aeonfun/aeon) agent watch tokenized stocks on Base, using keldrin's free API. No key is needed and the skills never pay or sign.

| Skill | Default schedule (UTC) | What it sends |
|---|---|---|
| keldrin-watchlist | 21:30 weekdays | Asset Check changes for your tokens |
| keldrin-corporate-actions | 13:00 weekdays | Dividends due in the next 14 days, with the SEC filing |
| keldrin-nav-watch | hourly 13:10–21:10 weekdays (covers US hours in winter and summer) | A NAV that stopped updating when it should have, and its recovery |
| keldrin-price-gap | hourly 13:40–21:40 weekdays | DEX price vs NAV beyond your threshold (default 3%) |
| keldrin-new-listings | 22:00 daily | New tokenized stocks on Base |

Install:

```bash
bin/install-skill-pack danbuildss/Keldrin --path integrations/aeon
```

Skills install disabled. Enable the ones you want and set `var` to your tickers, for example `NVDAc,AAPLc`. For keldrin-price-gap, add a threshold such as `NVDAc,AAPLc@2`.

What the skills report are facts from keldrin with their sources, not investment advice. "unknown" stays unknown. Docs: https://usekeldrin.co/docs

Licence: MIT, for this folder only (see LICENSE). The rest of the repository is not covered.
