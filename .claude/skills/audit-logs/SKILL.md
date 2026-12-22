---
name: audit-logs
description: Audit and analyze DaysideStation logs for patterns, errors, and compliance
---

# Audit Logs

Audit DaysideStation logs for errors, performance problems, and logging-standard compliance.

## Parameters

- `mode`: Audit mode - one of errors, performance, compliance, full, custom (default: full)
- `timeRange`: Time range to audit (e.g., '1h', '24h', 'today', 'all') (default: 1h)
- `logFile`: Path to log file (default: dev.log)
- `eventFilter`: Filter by event pattern (regex) (default: none)
- `format`: Output format - one of summary, detailed, json (default: summary)

## Process

> Drafted by an assistant from the parameters above; the original skill had no body. Not yet run against the log store, so treat the steps as a starting point and correct them on first use.

1. Read the log file for the requested time range and apply `eventFilter` if given.
2. Depending on `mode`, report error patterns, slow operations, or events that break the logging standards (see the `logging-consistency` skill).
3. Present the result in the requested `format`.
