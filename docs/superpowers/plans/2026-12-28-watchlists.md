# Watchlists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Manage weekly scripture lists in Admin and consume them with independent progress in Study.

**Architecture:** Content catalog computes schedules, playback uses the same selection policy, and the existing YAML progress store owns reading positions. Admin loads a revisioned document while Study receives only authorized schedule data.

**Tech Stack:** Express, YAML, React, CodeMirror, Vitest and Playwright.

**Spec:** docs/superpowers/specs/2026-12-28-watchlists-design.md

### Content catalog

- [x] Add tests alongside ListManagementService for automatic eligibility, weekly order, rotation, fallback and stale writes. Run the focused tests to reproduce gaps.
- [x] Extend ListManagementService with studyLists and studySchedule and expose the revisioned document and preview through api/admin/content.mjs. Share edition selection with ReadalongAdapter.
- [x] Test parsing and preserving YAML, duplicate UIDs, legacy rows and two revisions of one document.

### Study progress

- [x] Test a complete, bookmark and stale undo in two namespaces in server/api/study.test.mjs.
- [x] Mount the study router at /api/v1/content/study in api.mjs and app.mjs. Resolve each edition from the schedule. Add a synchronous scoped record update to YamlMediaProgressMemory.
- [x] Verify local list identity, the cast payload, permissions and schema against a disposable API fixture.
- [ ] Verify physical cast acknowledgement and the installed Linux inventory.

### Interfaces

- [x] Cover schedule moves and discard in ListsFolder tests. Add the Schedule tab, context menu and editor using the shared Admin YAML control.
- [x] Replace the placeholder in StudyApp.jsx. Verify list changes, resume, cast dispatch, failures and explicit completion with isolated data.
- [x] Run focused Vitest suites, the frontend build and Deslopify on desktop and phone. Inspect overlays, keyboard actions and failure states. Review the diff before publishing directly to main.
