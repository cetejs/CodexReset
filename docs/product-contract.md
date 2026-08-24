# Product contract

## Product promise

The product reports evidence and uncertainty. It must never present a Tibo post as proof that one specific user's allowance has reset.

## Reset definitions

### Global reset

A reset intended for a stated population of ChatGPT Work or Codex accounts. A global event can move through these states:

- `rumored`: suggestive text without a concrete commitment.
- `announced`: a reset is promised, but no usable landing window exists.
- `scheduled`: an explicit point or bounded landing window is provided.
- `propagating`: rollout has begun but may not have reached every account.
- `confirmed`: the source explicitly states that the reset landed or was propagated.
- `cancelled`: the source explicitly withdraws the reset.

Only `confirmed` supplies global ground truth. An announcement or schedule is prediction input, not ground truth.

### Personal reset

A reset observed on the current user's account. It is recorded only when:

- the user presses **My allowance has reset**, or
- a future, separately approved account-status adapter supplies an observation.

Personal reset time must never be inferred from a global announcement. Personal and global metrics are calculated separately.

## Prediction target

The first release predicts a global landing interval. A prediction contains:

- creation time;
- earliest and latest landing time;
- confidence;
- evidence post IDs;
- algorithm version;
- status (`active`, `superseded`, or `resolved`).

Prediction rows are append-only. A later prediction may supersede an earlier prediction, but must not overwrite it.

## Accuracy contract

The dashboard reports all of the following together:

- reviewed event count;
- resolved event count;
- interval coverage;
- mean interval width;
- median absolute error of the interval midpoint;
- early/late bias;
- confidence calibration when sample size permits;
- comparison with a documented simple baseline.

Accuracy is shown as **insufficient evidence** until at least 10 independent resolved global events exist. Personal accuracy is shown separately and follows the same threshold.

Backtests must be time ordered. A forecast may use only records available at its `created_at` time.

## Time handling

- Store timestamps as UTC ISO 8601 strings.
- Display Asia/Shanghai by default.
- Preserve the source timezone expression in extracted evidence.
- Treat ambiguous phrases such as `14pm PST` as requiring human review.

## Acceptance criteria

- A source post is stored once by source post ID.
- Raw source text remains unchanged.
- Every derived label records its reviewer or algorithm version.
- Global and personal observations cannot be mixed in one metric.
- Predictions cannot be edited after creation.
- The UI displays uncertainty and sample size beside every accuracy claim.
- Collection and integration failures never block the official Codex client.

## Human review gate

- Automated classification is a suggestion, not historical truth.
- Every newly collected relevant post starts in `pending` state.
- The reviewer may change its label and proposed event ID.
- Only an explicit approval adds the post to an event evidence chain.
- Rejections and approvals are written to the audit log.
