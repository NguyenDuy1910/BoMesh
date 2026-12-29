"""AI use: what is measured, what is limited and what the providers say.

- :mod:`.metering` — who a model call is for (:func:`~.metering.ai_usage_scope`) and the
  process's buffer of the usage providers report with every response;
- :mod:`.ledger` — writes that buffer to ``ai_usage_days``;
- :mod:`.limits` — the monthly limits and the check before anything calls a model;
- :mod:`.quotas` — the AiQuota resources and SummarizeAiUsage;
- :mod:`.providers` — spend, limits and credit from the providers' own APIs.

Import from the module that defines a name: ``metering`` is imported by the model
clients and by parsing processes, so this package imports nothing itself.
"""
