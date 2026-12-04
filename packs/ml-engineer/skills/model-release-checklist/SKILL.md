---
name: model-release-checklist
description: Checklist before releasing a machine learning model to production. Use when shipping, replacing or retraining a production model.
---

# Model release checklist

1. **Reproducible:** data snapshot, code commit, config and seed are recorded; the model can be rebuilt.
2. **Beats the current model** on the agreed offline metric, on a held-out set that matches production.
3. **Slices:** performance checked on important segments and edge cases, not just the average.
4. **Serving parity:** the same features are computed the same way in training and serving; a sample of production requests gives the same predictions offline and online.
5. **Budgets met:** latency (p50 and p99), memory and cost per prediction.
6. **Safety:** behavior on bad input (missing fields, out-of-range values) is defined.
7. **Rollout:** shadow or canary first, with a success metric and a stop condition.
8. **Monitoring:** input drift, prediction distribution, errors and the business metric, each with alerts.
9. **Rollback:** the previous model can be restored with one command.
10. **Documentation:** a model card (see model-card).
