# Queue monitoring

The existing authenticated Prometheus endpoint reports `petad_queue_jobs`
(waiting, active, failed, delayed and completed),
`petad_queue_processing_duration_p95_seconds`, and `petad_queue_stuck_jobs`.
Samples use the four current BullMQ queues. P95 is the nearest-rank estimate
for the 100 most recent retained completions, or zero when no completed
durations are available. Stuck-job counts are bounded to 500 active entries
per sample. A failed Redis sample leaves the previous snapshot in place.

The monitor checks both long-running active jobs (including jobs that keep
renewing their BullMQ lock) and a growing waiting count. It alerts with
queue, category and count only, without user IDs or job payloads.

| Variable                    | Default                                              |
| --------------------------- | ---------------------------------------------------- |
| `QUEUE_MONITOR_INTERVAL_MS` | `15000`                                              |
| `QUEUE_STUCK_MULTIPLIER`    | `3`                                                  |
| `QUEUE_EXPECTED_MS_<QUEUE>` | `30000`; `60000` for `DATA_EXPORT`                   |
| `QUEUE_BACKLOG_THRESHOLD`   | `50`                                                 |
| `QUEUE_ALERT_COOLDOWN_MS`   | `300000` per replica, queue and category             |
| `QUEUE_ALERT_WEBHOOK_URL`   | Optional HTTPS destination; alerts are always logged |

Use uppercase queue names with underscores: `NOTIFICATIONS`, `DATA_EXPORT`,
`WEBHOOKS`, and `REVENUE_REPORTS`. An alert receiver should deduplicate
events from multiple API replicas. Only configure a trusted webhook URL.
