# wayfinder · מפת קוד וקטלוג מאגר

<!-- code-atlas-live-sync-20261221 -->
## קטלוג חי לענף הנוכחי (`feature/israel-coordinate-human-labels-20261213`)

- **מאגר:** `davidpovarsky/wayfinder` · **ענף:** `feature/israel-coordinate-human-labels-20261213` · **בסיס מסונכרן:** `605c735bb770` · **תאריך סנכרון:** `2026-12-21`
- **סה״כ נתיבים במעקב (אחרי ניקיון):** `553` · **תיקיות קוד:** `99`
- **קבצי הקטלוג החי:** [תיקיות מימוש](.github/code-atlas/current/MODULES.md) · [עץ מלא](.github/code-atlas/current/TREE.txt) · [מפתח נתיבים](.github/code-atlas/current/paths.tsv) · [הצהרות קוד](.github/code-atlas/current/symbols.tsv)
- **כללי נקיות וראיות:** [`EVIDENCE_ARCHIVE.md`](EVIDENCE_ARCHIVE.md) · [`.github/workflows/evidence-hygiene-guard.yml`](.github/workflows/evidence-hygiene-guard.yml)

### עץ ברמה העליונה (feature/israel-coordinate-human-labels-20261213)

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
  ISRAEL.md
  LICENSE
  README.md
  components.json
  deploy/  (4)
  docs/  (20)
  env-schema.json
  eslint.config.js
  israel-compat/  (11)
  package-lock.json
  package.json
  scripts/  (2)
  src/  (471)
  static/  (1)
  svelte.config.js
  tailwind.config.js
  tsconfig.json
  vite.config.js
  vitest-setup.js
```

### התפלגות נתיבים (feature/israel-coordinate-human-labels-20261213)

| סוג משוער | כמות | דוגמאות |
|---|---:|---|
| בדיקות | 171 | `israel-compat/tests/browser-deeplink-gps-smoke.py` · `israel-compat/tests/browser-location-smoke.py` |
| מסכים וממשק | 133 | `components.json` · `src/components/ArrivalDeparture.svelte` |
| מימוש | 96 | `deploy/link-telegram.py` · `deploy/redeploy-oracle.sh` |
| משאבים ונכסים | 65 | `.claude/settings.json` · `.env.example` |
| תיעוד | 40 | `.claude/agents/code-reviewer.md` · `.claude/agents/code-simplifier.md` |
| שירותים וליבה | 40 | `deploy/wayfinder-israel.service` · `src/lib/Provider/ArcGISMapProvider.svelte.js` |
| בנייה וכלים | 4 | `.github/workflows/build.yml` · `.github/workflows/evidence-hygiene-guard.yml` |
| מודלים וחוזים | 4 | `env-schema.json` · `src/lib/Insights/types.js` |
<!-- /code-atlas-live-sync-20261221 -->

## לפני כתיבה ובדיקות

1. בדקו את הענף ואת השינויים המקומיים (`git status --short --branch` ו־`git rev-parse HEAD`).
2. קראו את `AGENTS.md` / `CLAUDE.md` ואת `EVIDENCE_ARCHIVE.md` לפני הוספת קבצים.
3. שמרו על הפרדת Upstream/Downstream; אל תשמרו ראיות, לוגים או `.xcresult` בתוך המאגר (שמרו תחת `/mnt/development/projects/agent-evidence/wayfinder/` או `.reports/`).
4. ודאו שכל קובץ קוד חדש רשום ב־`Package.swift` / `.xcodeproj` / מניפסט הבנייה המתאים.
