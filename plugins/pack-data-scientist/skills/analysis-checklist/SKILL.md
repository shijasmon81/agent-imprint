---
name: analysis-checklist
description: Checklist for running a data analysis or modeling experiment end to end. Use when starting an analysis, training a model or evaluating results.
---

# Analysis checklist

1. **Question.** Write the decision this analysis supports and the metric that answers it.
2. **Data.** Record source, date pulled and row counts. Profile columns: types, missing values, ranges, duplicates.
3. **Split.** Create train, validation and test sets before exploring features. For time data, split by time.
4. **Baseline.** Fit the simplest reasonable model (mean, majority class, last value, linear).
5. **Iterate.** Change one thing at a time; log each run with its parameters and seed.
6. **Evaluate.** Use the validation set for choices. Report the test score once, with an interval.
7. **Error analysis.** Look at the worst errors and at performance by important segments.
8. **Write-up.** Answer to the question first, then method, results with uncertainty, limitations, and next steps.
