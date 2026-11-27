# 0001 — The forms plugin owns the builder and the intake

**Status: Accepted** (points accepted from 21 October 2026; moved from SHADE's records on 27 November 2026). Built; the plugin took the builder and the intake over from core in batch E3a, 18 November 2026. Core's part, that core has no forms feature, is SHADE's [0013](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0013-capabilities-shade-gives-plugins.md) point 6. Changes: [history](history/0001.md).

## Context
The contact form plugin was merged into the forms plugin (old 0025; Dimitri, 21 October 2026), and batch E3a took the
intake out of core too on 18 November 2026. The points below were the plugin's part of SHADE's
[0013](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0013-capabilities-shade-gives-plugins.md) point 6 (before 26 November 2026, 0010 point 9) until 27
November 2026, moved word for word and numbered from 1; SHADE's index maps them. Core keeps the rule they rest on:
core has no forms feature, and the forms plugin owns the builder, the intake, the submissions and the inbox.

## Decision
1. **The builder** is the plugin's collection `forms-forms`: a name, fields (label, kind, required, choices, help), a
   button, a message after sending, the consent it asks for and where submissions are emailed (left out of the
   content API). Every field and choice has a stable `key`, following its label until the form is published and then
   kept; a field may carry a purpose (`role`, from HTML's autocomplete names); the form has its own `key`. The
   publish check refuses a published form's key changing and a field's key changing its kind.
2. **Visitors post** to `POST /api/v1/user/forms/submit` (the plugin's route, the same prefix as before), rate-limited
   per IP. Only published forms and only their fields are accepted, each checked against its kind; answers are
   keyed by field key. The shared spam check (honeypot, fill time, rate limit) drops bots quietly. Only a keyed hash
   of the IP is kept. Each published version has a JSON Schema of its answers (`forms_contracts`).
3. **A contact form** is a form with name, email and message fields. On a website page it is the forms plugin's Form
   starter, which the website editor lists with a pick of the form (point 17 of
   [0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md); [0012](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0012-the-plugin-sdk-and-how-plugins-connect.md) point 26)
   and which sends with the tree's `callRoute` action ([0015](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0015-pages-are-typed-data.md)); placing it on
   a page is the website plugin's.
4. **Submissions** (`forms_submissions`) keep each answer's key, kind, purpose and value, the form's key and version,
   the language and the consent, and are linked to a contact through the field with the purpose `email`, unconfirmed
   ([0002](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0002-what-belongs-in-core.md) point 24). They are emailed to the form's addresses in each
   recipient's language with the plugin's own email template `forms.submission` ([0013](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0013-capabilities-shade-gives-plugins.md) point 25), reply-to the sender.
5. **The inbox** is the plugin's own screen (`/plugins/forms/submissions`) with a dashboard widget: new submissions
   counted, read and unread, a CSV export (UTF-8 with BOM, values that would be spreadsheet formulas defused; a
   session-only route, `personal: true`, experimental), delete on request. Its actions are the plugin's own,
   `forms.submissions.read` and `forms.submissions.delete`: editors have both, the AI neither ([0010](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0010-permissions.md)).
   Building forms is the collection's own actions.

## Rejected alternatives
- **Two form features** (a contact form plugin beside the form builder): they did almost the same thing.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Bots or forged fields in a form | Published forms only, each field checked; honeypot and fill time | `plugins/forms/test/server/submit.test.ts`: "refuses what the form doesn't take, every field at once, in the page's language", "drops spam quietly and takes only published forms" |
| A CSV export running formulas in a spreadsheet | Formula-like values defused | `plugins/forms/test/server/inbox.test.ts`: "exports a form's submissions as CSV, by key, a formula defused, and audits it" |
