<p align="center">
  <img src="public/brand/veritrail-mark.svg" alt="VeriTrail" height="72">
</p>

<h1 align="center">VeriTrail</h1>

VeriTrail follows every diagnostic specimen from a village health centre to a laboratory. Each handoff is confirmed by both sides, late or conflicting records are flagged for a supervisor, and a rejected or unverified specimen can never receive an authorised report.

Built by Team Vantaspark for Theme 4: Public Health Systems and Diagnostic Assurance.

## Team Vantaspark

- Vaibhavi R Sawant: developer and presenter
- Sweta Kevat: testing and quality

## Stack

Next.js (App Router, TypeScript), Tailwind CSS, Supabase (Postgres, Auth, Realtime, Row Level Security), react-leaflet, hosted on Vercel.

## Setup

1. Copy `.env.example` to `.env.local` and fill in the values from your Supabase project.
2. Run `supabase/schema.sql` in the Supabase SQL Editor.
3. `npm install`, then `npm run seed` to create the demo accounts and data.
4. `npm run dev` and open http://localhost:3000.

All patients, facilities and people in the demo data are fictional.

## License

MIT, see LICENSE.
