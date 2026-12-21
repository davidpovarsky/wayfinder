# wayfinder · מפת קוד וקטלוג מאגר

<!-- code-atlas-live-sync-20261221 -->
## קטלוג חי לענף הנוכחי (`develop`)

- **מאגר:** `davidpovarsky/wayfinder` · **ענף:** `develop` · **בסיס מסונכרן:** `e569f53d8a68` · **תאריך סנכרון:** `2026-12-21`
- **סה״כ נתיבים במעקב (אחרי ניקיון):** `532` · **תיקיות קוד:** `95`
- **קבצי הקטלוג החי:** [תיקיות מימוש](.github/code-atlas/current/MODULES.md) · [עץ מלא](.github/code-atlas/current/TREE.txt) · [מפתח נתיבים](.github/code-atlas/current/paths.tsv) · [הצהרות קוד](.github/code-atlas/current/symbols.tsv)
- **כללי נקיות וראיות:** [`EVIDENCE_ARCHIVE.md`](EVIDENCE_ARCHIVE.md) · [`.github/workflows/evidence-hygiene-guard.yml`](.github/workflows/evidence-hygiene-guard.yml)

### עץ ברמה העליונה (develop)

```text
  .claude/  (8)
  .cursor/  (7)
  .env.example
  .git-blame-ignore-revs
  .github/  (3)
  .gitignore
  .mcp.json
  .npmrc
  .prettierignore
  .prettierrc
  .vscode/  (2)
  AGENTS.md
  CLAUDE.md
  CONTRIBUTING.md
  EVIDENCE_ARCHIVE.md
  LICENSE
  README.md
  components.json
  docs/  (19)
  env-schema.json
  eslint.config.js
  package-lock.json
  package.json
  scripts/  (2)
  src/  (467)
  static/  (1)
  svelte.config.js
  tailwind.config.js
  tsconfig.json
  vite.config.js
  vitest-setup.js
```

### התפלגות נתיבים (develop)

| סוג משוער | כמות | דוגמאות |
|---|---:|---|
| בדיקות | 163 | `src/components/__tests__/ArrivalDeparture.test.js` · `src/components/__tests__/FullPageLoadingSpinner.test.js` |
| מסכים וממשק | 133 | `components.json` · `src/components/ArrivalDeparture.svelte` |
| מימוש | 90 | `eslint.config.js` · `scripts/slack-board.mjs` |
| משאבים ונכסים | 62 | `.claude/settings.json` · `.env.example` |
| תיעוד | 38 | `.claude/agents/code-reviewer.md` · `.claude/agents/code-simplifier.md` |
| שירותים וליבה | 38 | `src/lib/Provider/ArcGISMapProvider.svelte.js` · `src/lib/Provider/GoogleMapProvider.svelte.js` |
| בנייה וכלים | 4 | `.github/workflows/build.yml` · `.github/workflows/evidence-hygiene-guard.yml` |
| מודלים וחוזים | 4 | `env-schema.json` · `src/lib/Insights/types.js` |
<!-- /code-atlas-live-sync-20261221 -->

## לפני כתיבה ובדיקות

1. בדקו את הענף ואת השינויים המקומיים (`git status --short --branch` ו־`git rev-parse HEAD`).
2. קראו את `AGENTS.md` / `CLAUDE.md` ואת `EVIDENCE_ARCHIVE.md` לפני הוספת קבצים.
3. שמרו על הפרדת Upstream/Downstream; אל תשמרו ראיות, לוגים או `.xcresult` בתוך המאגר (שמרו תחת `/mnt/development/projects/agent-evidence/wayfinder/` או `.reports/`).
4. ודאו שכל קובץ קוד חדש רשום ב־`Package.swift` / `.xcodeproj` / מניפסט הבנייה המתאים.
