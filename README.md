<p align="center">
  <img src="public/brand/veritrail-mark.svg" alt="VeriTrail" height="72">
</p>

<h1 align="center">VeriTrail</h1>

VeriTrail follows every diagnostic specimen from a village health centre to a laboratory. Each handoff is confirmed by both sides, late or conflicting records are flagged for a supervisor, and a rejected or unverified specimen can never receive an authorised report.

Built by Team Vantaspark for Theme 4: Public Health Systems and Diagnostic Assurance.

## Live demo

[Open VeriTrail](https://vantaspark.vercel.app/)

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

## Test results

From `npm run test:flow` against the live demo database on 2026-12-12: 19 of 19 checks passed. Each run uses fresh samples.

| Check | Result |
|---|---|
| Supervisor authorises the report | Pass |
| Gate refuses a result naming another patient | Pass |
| Authorise is refused for that sample | Pass |
| A result with a missing value is refused | Pass |
| A result for the wrong test is refused | Pass |
| A wrong tube raises an alert | Pass |
| Refusal leaves a row in the activity log | Pass |
| A stale update is refused | Pass |
| Same name search lists two separate patients | Pass |
| Same name samples keep their own patient and test in the nurse list | Pass |
| Journey header shows each sample's own patient | Pass |
| One bundle scan moves every tube | Pass |
| A relay waits until both couriers confirm | Pass |
| A missing tube raises an alert | Pass |
| Rejection creates a recollection request and a patient message | Pass |
| Reassignment keeps the chain intact | Pass |
| An open alert blocks the report until resolved with a reason | Pass |
| Gate passes after a correct result | Pass |
| VT-1015 still passes the report gate | Pass |

Tamper evidence: every custody entry is chained to the one before it, so an edit to history is detectable. Tamper evident, not tamper proof.

## License

MIT, see LICENSE.
