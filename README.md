# FinancePro

Lending management system: Node.js/PostgreSQL (PGlite) backend, React web app, Electron desktop shell, Expo mobile client.

## Quick start

```bash
npm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
npm run dev
```

API runs on `http://localhost:4000`, web on `http://localhost:5173`.

Seed users:
- `admin@financepro.local` / `Admin@12345`
- `manager@financepro.local` / `Manager@12345`
- `agent@financepro.local` / `Agent@12345`

## Scripts

- `npm run dev` – API + web
- `npm run typecheck` – API + web typecheck
- `npm run build` – API + web build
- `npm run backup` / `npm run restore` – logical backup CLI
- `npm run dev:desktop` – Electron shell
- `npm run dev:mobile` – Expo client

## Deployment

### Backend (Render)
Use `render.yaml`. Set `WEB_ORIGINS` to your Vercel URL. A persistent disk is mounted at `/var/data` (set `FINANCEPRO_DATA_DIR=/var/data`). Render disks require a paid plan.

### Frontend (Vercel)
Project root: `apps/web`. Build command `npm run build`, output `dist`. Set `VITE_API_URL` and `VITE_SOCKET_URL` to the Render API URL.

### Desktop
```bash
cd apps/desktop
npm install
npm start
```
Set `FINANCEPRO_WEB_URL` to use a hosted web build instead of the local `apps/web/dist`.

### Mobile (Expo)
```bash
cd apps/mobile
npm install
npx expo start
```
Set `EXPO_PUBLIC_API_URL` to your API URL. Uses only Expo-compatible JavaScript dependencies (no native modules).

## Notes
- Currency is shown as `₹` in the UI and `Rs.` in PDFs because PDFKit's built-in fonts lack the rupee glyph.
- Audit logs are immutable via a database trigger.
- WhatsApp delivery requires a Meta Cloud API token and phone number ID.
