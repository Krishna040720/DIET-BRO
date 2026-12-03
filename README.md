# Diet bro

Personal nutrition, macro, and micronutrient tracking app built for both **Gym mode** (training vs. rest-day macros, protein-first) and **Everyday mode** (balanced calories and ICMR-NIN micronutrient coverage).

## Architecture

- **Backend**: Express (`server/index.ts`) with serialized atomic JSON persistence (`server/store.ts`, stored in `data/`) and server-only Gemini API integration (`server/scanner.ts` via `@google/genai`).
- **Shared Engine**: `src/shared/` — Mifflin-St Jeor & Katch-McArdle targets (`nutritionEngine.ts`), ICMR-NIN 2020/2024 RDA table (`icmrRda.ts`), USDA FoodData Central & IFCT 2017 food reference database with Hindi/Hinglish aliases (`foodDatabase.ts`), Indian household portions (`indianPortions.ts`), nutrient verdict calculator (`verdictEngine.ts`), and goal-completion food suggester (`foodSuggester.ts`).
- **Frontend**: React 19 + TypeScript + Vite PWA (`src/`, Direction A "Tiffin & Ledger") with offline shell caching (`public/sw.js`), queued offline log/water/weight sync (`src/utils/offlineSync.ts`), and meal-time reminders (`src/utils/mealReminders.ts`).

## Nutrition Data & Medical Notice

- Micronutrient values (`fiber`, `sugar`, `sodium`, `calcium`, `iron`, `vitaminC`, `vitaminB12`) come only from **USDA FoodData Central** or **IFCT 2017**; unpublished fields are stored as `null` rather than invented.
- Daily allowances follow **ICMR-NIN (2020 / 2024)** Indian Recommended Dietary Allowances by age and sex (`src/shared/icmrRda.ts`).
- Weight-loss calorie deficits are blocked for users under 18, and calorie safety floors (`1500` kcal male / `1200` kcal female) apply.
- **Not Medical Advice**: All numbers and photo/AI estimates are informational only. Consult a doctor or registered dietitian for any medical condition.

## Setup & Commands

1. Copy `.env.example` to `.env`, configure `GEMINI_MODEL` and `GEMINI_FALLBACK_MODEL` (defaults are already populated in `.env`), and optionally add `GEMINI_API_KEY` (kept strictly on the server; never bundled into client code).
2. Transient Gemini `503`/`429` errors retry up to 3 times (`1s`, `3s`, `7s`), switch to `GEMINI_FALLBACK_MODEL`, log real errors only on the server console, and surface a friendly retry prompt in the Scan view.
3. Install & run:

```bash
npm install
npm test
npm run typecheck
npm run build
npm start
```

For development with hot reload (`vite` + `tsx watch`):

```bash
npm run dev:all
```

## Key Features & Endpoints

- `POST /api/profile/preview` & `PUT /api/profile` — live onboarding & Gym/Everyday mode + Training/Rest day targets
- `GET /api/foods` / `GET /api/foods/:id` — Hindi/Hinglish & English search with nullable micronutrients & `dataSource`
- `POST /api/verdict` — `% of daily need` + plain-language summary for `"food"`, `"scan"`, or `"day"`
- `POST /api/scan` — camera/photo/label/text/barcode scanning with gram sliders & `estimated`/`rough` badges
- `GET /api/recents`, `GET/POST/DELETE /api/favorites`, `POST /api/logs/copy-yesterday`, `GET /api/streaks`, `GET/POST /api/suggestions`
- PWA Service Worker + offline queue auto-sync (`src/utils/offlineSync.ts`) and configurable meal-time reminders (`src/utils/mealReminders.ts`)
