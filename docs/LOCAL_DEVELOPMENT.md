# Local Development

## Requirements
- Node.js 22 or newer
- npm

## Run the web prototype
```bash
npm install
npm run dev
```

Open the local URL printed by Vite (normally http://127.0.0.1:5173).

## Enable AI script generation
1. Create a free API key at https://openrouter.ai/keys.
2. Copy `.env.example` to `.env.local`.
3. Set `OPENROUTER_API_KEY=your_key` in `.env.local`.
4. Restart the Vite server and use **Generate with AI** in Production.

The app uses OpenRouter's `openrouter/free` router. It selects from available free models only; it does not fall back to paid models. Free-model requests are rate-limited (currently 50/day for accounts that have not purchased at least $10 in credits, with 20 requests/minute). Availability and model quality can vary. No key is stored in browser localStorage or committed to Git.

For Vercel deployment, add `OPENROUTER_API_KEY` as an encrypted Environment Variable in Project Settings, then redeploy. The serverless endpoint is `/api/generate-script`.

## Production build
```bash
npm run build
npm run preview
```

## Current prototype limits
- Product records and content plans are stored in browser localStorage, not a shared database.
- The sample SUSTEAS kettle is demo data, not a live verified recommendation.
- AI creates a creative draft from product notes; it does not independently verify Amazon facts, media rights, safety, or affiliate eligibility.
- Product discovery, Amazon data retrieval, affiliate reporting, video rendering, YouTube OAuth and publishing are not connected yet.
- The current UI is a responsive web prototype. It is not yet packaged as a macOS desktop application.

## Data safety
Do not place API keys, OAuth secrets, Amazon passwords or other credentials in source files or browser storage. A later desktop runtime should use macOS Keychain for secrets and a local SQLite database for durable records.
