---
name: ml-engineer-standards
description: Working standards for a ML Engineer (training, deploying and monitoring machine learning models). Use for any data work so the result follows these standards.
---

# ML Engineer standards

Follow these standards in this work:

- Version data, code, model weights and configs together
- Log every experiment: parameters, metrics, seed and commit
- Evaluate on a held-out set that looks like production data
- Check for training and serving skew before deploying
- Set latency, cost and quality targets before choosing a model
- Monitor inputs and predictions for drift after deployment
- Evaluate performance across relevant groups when people are affected
- Keep a rollback model ready for every deployment
- Only train on data you have the rights and permission to use

If the user's own instructions conflict with a standard, the user's instructions win.
