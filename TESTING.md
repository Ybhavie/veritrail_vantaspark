VeriTrail test notes for Sweta

WHAT CHANGED
- Every sample now travels with proof. Each hand over is confirmed by both people, and every step shows who did it, with their staff ID.
- Tests have profiles: the right tube, cap colour, minimum blood, safe temperature and time limit. The lab checks the cap colour and enters results in the right boxes.
- Nurses can pack several tubes into one bundle. Couriers pick it up with one scan and can pass it to another courier. The lab ticks off each tube.
- When a lab rejects a sample, the centre is asked to collect again and a message for the patient appears in the Outbox. Nothing is sent for real.
- Anyone can check a sample's record from the QR on its label. Nurses can open a returning patient's record book.

BEFORE YOU START
- Site: https://veritrailvantaspark.vercel.app (use the deployed site, not localhost)
- Tap the demo cards only. Never type real passwords or real patient data.
- If something looks old, hard refresh (Ctrl+Shift+R) or open a private window.
- The team has already run every database update. If the demo data looks empty or odd, ask them to run npm run seed and then npm run seed:volume.

HOW TO TEST

A. Signing in
1. Open the site and tap Sign in. Tap the Nurse card: it goes straight in, with no centre to pick.
2. Sign out (top right). Tap the Courier card: it asks Which courier? and lists 4 names. Tap the Laboratory card: it asks Which lab?

B. Nurse
3. Sign in as Nurse. Open New specimen. Tap Find and search Asha. You should see more than one patient named Asha Naik, each with a different code, age and village. Pick one.
4. Pick the test Fasting blood sugar. You should see a Fluoride tube, Grey cap and a fasting reminder. Type 1 in Volume: a red warning about the 2 ml minimum appears. Change it to 2 and register.
5. Open the label. It shows the cap colour, the patient code (never the name), and Collected by Anita Naik, NUR-0001.
6. Register a second sample going to the same lab. Back on My specimens, in Pack a bundle, tick both, type 5 as the temperature and tap Pack. You should see Bundle BN-xxxx packed. Write down the code.

C. Courier
7. Sign in as Courier, pick Rohan Gawas. In Bundles, type the bundle code and 5, tap Pick up bundle. You should see Picked up bundle with 2 tubes. Tap it again: it says nothing changed.
8. Under the bundle, pick Sameer Kerkar, type Mapusa as the meeting point, tap Hand over to courier. You should see Waiting for the other courier to confirm.
9. Sign in as Courier, pick Sameer Kerkar. Type the code, tap Take over from a courier. Then type 5 and tap Hand over at the lab.
10. REFUSED: sign in as Rohan Gawas again and try Hand over at the lab with that code. You should see You are not carrying this bundle.
11. Check that no courier screen shows a patient name.

D. Lab
12. Sign in as Laboratory and pick the lab your bundle went to. In Bundles to check, tap Check this bundle, tick only ONE tube, type 5, tap Confirm. You should see Expected 2, received 1, VT-xxxx missing. An alert was raised.
13. On Inspect, check the cap colour and tube for the received sample, then reject it with Too little blood.

E. Supervisor
14. Sign in as Supervisor. On the Dashboard, scroll to All specimens: about 134 samples. Pick a courier, then a status. The list and the numbers in brackets change.
15. Open Exceptions. You should see the Missing tube alert among about 40 others. Type a reason of at least 5 letters and tap Resolve. It moves to Resolved.
16. Open Outbox. You should see a simulated message for the rejected patient, with only the last two digits of the phone.
17. Open the rejected sample's journey. Under the title: Rejected at (lab): too little blood. Recollection requested. New sample pending.
18. Open Reports. Find VT-1015 and tap Authorise. It becomes Report authorised.
19. Open Audit trail, pick a sample, tap Verify journey: Chain intact. Tap Tamper with a copy: the changed entry and every entry after it show as broken. The real record is not changed.
20. Open Staff: 12 people, each with an ID like NUR-0001.

F. Proof and record book
21. Open any journey and tap Audit report. You should see every step with device time, server time and a fingerprint, plus a QR. Tap Print report: only the white report prints.
22. Scan that QR with a phone. A page shows Record intact, the number of entries and handoffs, and no patient name. Change one letter in the link: it says No record matches this link.
23. As Supervisor, open Record book, type PID-000010 and tap Open. No second check is needed. Note the age shown.
24. Sign in as Nurse and open Record book. Type PID-000010, pick Age, type a wrong age, tap Open. REFUSED: The code and the check do not match a patient.
25. Type the age you noted and tap Open. You see samples from Pernem and Valpoi, report values only for authorised reports, and no phone number.

G. Phone width
26. On a phone, sign in as Nurse and open New specimen, then as Courier open My route. Nothing scrolls sideways and every button is easy to tap.

IF SOMETHING GOES WRONG
Send the page address, the role you signed in as, what you tapped, what you expected, what happened, and a screenshot.

NOT YET BUILT (please do not report these as bugs)
- Track my sample page for patients
- Supervisor sign in codes from an authenticator app
- Invites. A person created on the Staff page cannot sign in yet.
- The message reader for SMS and lab spreadsheets
- A screen for the record book access log (it is saved, but only visible in the database)
- A consent tick on the register form (it is on the record book only)
- A third lab. The demo has two, Panaji and Margao.
