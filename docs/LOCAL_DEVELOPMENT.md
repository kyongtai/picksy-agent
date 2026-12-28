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

## Production build
```bash
npm run build
npm run preview
```

## Current prototype limits
- Product records are stored in browser localStorage, not a shared database.
- The sample SUSTEAS kettle is demo data, not a live verified recommendation.
- Product discovery, Amazon data retrieval, affiliate reporting, video rendering, YouTube OAuth and publishing are not connected yet.
- The current UI is a responsive web prototype. It is not yet packaged as a macOS desktop application.

## Data safety
Do not place API keys, OAuth secrets, Amazon passwords or other credentials in source files or browser storage. A later desktop runtime should use macOS Keychain for secrets and a local SQLite database for durable records.
