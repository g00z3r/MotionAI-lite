# Windows school imports and provider connections

Build the web app with `npm run build` and package the Windows app with `npm run build:desktop`. Open the printed Motion.exe path and keep the executable with its runtime folder. This build uses the existing Motion checkout and Node.js installation to start the server when needed. If the server is already running on port 3001, the executable opens that workspace.

From **Connections**, select a school platform, enter the campus URL, and sign in in the school window. Back in Motion choose **Find courses**, select courses and optional materials or grades, and review the changes before saving. The signed-in school session is separate from the Motion window. The application transfers the short-lived import authorization internally and uses the existing semester and revision checks.

Canvas and Brightspace can opt in to background checks while Motion.exe is open. Checks use the same approved account and course list. Windows protects the local connection authorization. Existing Chrome extension connections need a fresh opt-in in Motion.exe.

Google Calendar, Gmail, Outlook Calendar and Outlook Mail now have local OAuth app registrations. Motion opens consent in the system browser and leaves account selection and approval to the student. Verify campus sign-in and consent with the actual account when available. Schools can require an external browser or administrator approval, which may limit a particular campus login.

## Verification

- Production build, 215 automated tests and adaptation smoke passed.
- Edge fixtures passed calendar import, manual Outlook mail, all four school scanners, and desktop transport with cross-origin submissions rejected. The packaged Windows executable passed a Canvas fixture from sign-in window through review and save.
- The live server reported healthy and all four calendar and mail connection actions were configured. The restarted database matched the pre-restart backup byte for byte across all 27 semesters. Backup `data/backups/db-pre-windows-import-20261228-171015-786.json`.
