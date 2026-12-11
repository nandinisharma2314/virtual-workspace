# nannex workspace app

The customer-facing web app, built with Next.js 16 (App Router), React 19 and Tailwind CSS 4. All data
comes from the API in `../backend`; there is no mock data.

This Next.js version differs from older releases in places, so read `AGENTS.md` before changing code.

## Getting started

1. Start the API first (see `../backend/README.md`).
2. `cp .env.example .env.local`. Change `NEXT_PUBLIC_API_URL` if the API is not on http://localhost:3001.
3. `npm install`, then `npm run dev`, and open http://localhost:3000.

## Scripts

- `npm run dev` starts the development server.
- `npm run build` creates a production build, and `npm start` serves it.
- `npm run lint` runs ESLint.

## Where things live

- `app/` holds the routes: dashboard, chat, boards, projects, sprints, meetings, calendar, files,
  documents, inbox, reports, teams, templates, settings, workspace settings, invitations and the
  sign-in pages.
- `components/` holds the screens and their parts.
- `lib/apis.ts` has the API URL, the session token and the auth headers.
- `lib/WorkspaceContext.tsx` tracks the current workspace and the user's permissions in it.
- `lib/tasks.ts` and `lib/files.ts` are shared helpers for task status, due dates and file uploads.
