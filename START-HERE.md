# ZAVLEA V8 backend

Use Node.js 22+ and the matching V8 frontend. Follow the [upgrade steps](../START-HERE.md) to install dependencies, reuse your server environment and apply pending migrations. The API defaults to port 4000. `/api/ready` checks MongoDB readiness.

## Supabase

From the Supabase dashboard **Connect** dialog, copy the project base URL.

```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SECRET_KEY=sb_secret_your_server_key
```

In Project Settings → API Keys select a secret key from the same project. If your working environment already uses the legacy server key, retain `SUPABASE_SERVICE_ROLE_KEY` instead of filling the new variable. Keep these settings in `server/.env`. The frontend reaches the application API through its proxy.

| Bucket name | Visibility | App size limit | MIME types |
| --- | --- | --- | --- |
| teacher-branding | Public | 2 MB | image/png, image/jpeg, image/webp |
| payment-slips | Private | 5 MB | image/png, image/jpeg, application/pdf |
| subscription-slips | Private | 5 MB | image/png, image/jpeg, application/pdf |
| lesson-files | Private | 5 MB | application/pdf |

Within the server folder, `npm run check:storage` reads and checks the buckets. For a fresh Supabase project, `npm run check:storage -- --create-missing` creates the missing buckets and rechecks their settings. The command leaves existing bucket settings and files in place. Receipt links use short-lived signatures. Supabase bucket access and allowed MIME types should match the table.

A logo uses a public object URL in `teacher-branding`. New academy subscription receipts use the private `subscription-slips` bucket. Existing academy receipts saved in `payment-slips` remain readable in place. Super Admin opens each receipt using a short-lived signed link. `SUPABASE_URL` takes the base URL for the project. See [Supabase Project URLs](https://supabase.com/docs/guides/api/creating-routes) and [API keys](https://supabase.com/docs/guides/getting-started/api-keys).

## Permission and plan rules

- A lesson can be shared with additional exam years. For students from those years, only the explicitly shared lessons in that course are available. Exam type, grade, publication, academy, subscription, student approval and course access still apply.
- Approved students can start Rs. 0 courses immediately. Receipt-free access to a paid course is a teacher decision. Assistants can submit requests for the owner to review. The system keeps the fee and payment state and records a separate waiver.
- Assistants can view students, edit basic details and review account approval. Owners control academic access, private identity details, paid-course fees, course waivers, and assistant details, status, password reset and removal. Removing an assistant disables the account and ends its sessions while retaining its historical ID.
- Plans use numeric limits for registered students, draft plus published courses, and active assistants. Leave a field blank for unlimited. Zero means no new records in that category. The existing Academy Starter falls back to 100 students / 5 courses until explicit rules are saved. During renewal choose an active plan or keep the current one. Changing a limit applies to academies linked to that plan. Existing records are retained when usage exceeds a lowered limit.
- Platform audit is limited to the most recent 100 academy, plan and platform settings events. Student details, IPs and event metadata are excluded from the platform view. MongoDB's audit TTL expires records older than 90 days, including earlier audit records. Enrollment and payment records use separate collections.

## Verification

The backend integration suite uses a disposable MongoDB and local storage adapter. Run `npm test` from `server`. To check your connected Supabase project separately, run `npm run check:storage`. Set a session secret of at least 32 characters in production.

