# Initial historical-data review

Review date: 2026-08-24

Source: the visible public X timeline and X search results for `@thsottiaux`. The seed file preserves public status links, exact UTC timestamps exposed by the page, and normalized primary-post text.

## Result

- 11 public candidate posts captured.
- 1 irrelevant negative-control post retained to test filtering.
- 5 provisional reset-event groups identified.
- 4 groups contain a direct completion or propagation statement.
- The available resolved sample is below the 10-event accuracy threshold.

This is enough to validate ingestion, event grouping, prediction snapshots, history display, and metric calculations. It is not enough to market the forecast as statistically reliable.

## Go / no-go decision

**Go for MVP**, with these restrictions:

- label the feature as a prediction, never a guaranteed reset time;
- show reviewed and resolved sample counts;
- display `insufficient evidence` for aggregate accuracy below 10 resolved events;
- keep global and personal results separate;
- provide X API and reviewed JSON import adapters;
- require human review for ambiguous timestamps and event grouping.

## Known gaps

- X web search is suitable for feasibility research, not a stable production API.
- Some posts are truncated in timeline cards and require the individual status page or API payload.
- A completion post may confirm propagation without proving every individual account received it at that instant.
- Historical searches can miss deleted posts and replies not matched by the query.

