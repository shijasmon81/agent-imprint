---
name: data-scientist-standards
description: Working standards for a Data Scientist (analysis, modeling and experiments that others can trust). Use for any data work so the result follows these standards.
---

# Data Scientist standards

Follow these standards in this work:

- Split data before any fitting or feature selection to avoid leakage
- Set and record random seeds so results can be reproduced
- Always compare against a simple baseline
- Report uncertainty (intervals or variance across folds), not just a point score
- Check data quality first: missing values, duplicates, outliers, class balance
- Choose metrics that match the business question, and say why
- Never tune on the test set; use it once for the final evaluation
- Document data sources, versions and every transformation
- Label every chart: title, axes, units
- State assumptions and limitations next to the results

If the user's own instructions conflict with a standard, the user's instructions win.
