<picture><source media="(prefers-color-scheme: dark)" srcset=".github/brand/shade-logo-white.svg"><img src=".github/brand/shade-logo-ink.svg" alt="SHADE" height="40"></picture>

# Forms

A SHADE module (`forms`): editors build forms, a page shows one, and what visitors send is kept in an inbox in the
admin and emailed to the form's addresses. Every submission is the event `forms.submission.received`, its answers by
field key and purpose, for any module that acts on it. Forms were part of SHADE's core until SHADE decision 0002 point 3
moved them here. It uses SHADE only through `@shadestack/module-sdk`, and works with SHADE `^0.1.0`.

## Working on it
In the SHADE workspace (`shade-workspace`, with this repository at `plugins/forms`), SHADE's `.env` lists it:

```
SHADE_DEV_MODULES=../plugins/forms
```

`pnpm dev` in the workspace then loads it as if it were installed. Switch it on under *Modules* in the admin.

```
pnpm test        # its tests, its texts in both languages included (the service tests need SHADE's test Postgres)
pnpm typecheck
pnpm collections # the form collection's tables, after changing shared/collections.ts; then pnpm db:generate
pnpm db:generate # a migration after changing server/forms.sql.ts
pnpm test:e2e    # its admin in a browser: SHADE's test instance with this plugin installed as a package
pnpm test:site   # its Form starter on SHADE's built site, with the website plugin (content from e2e/site-seed.ts)
```

The browser tests need SHADE built first, Postgres and Redis, as for the other official modules.

## What is where

- `shared/collections.ts`: the `forms-forms` collection, the forms editors build. Every field has a `key` and every
  choice too, following their label until the form is published, then staying (SHADE's slug field with `from`); a
  field may have a purpose (`role`, HTML's `autocomplete` names); the form has a `key` of its own. Its tables are
  generated (`server/collections.generated.sql.ts`).
- `shared/schema.ts`: the field kinds and purposes, `toPublishedForm`, `SubmitInput` (the form's id, its fields' values
  by key, the honeypot `website`, `elapsedMs`, the consent text, the page's language and its id), `Answer` (`{ key, kind,
  role, label, value, choice }`: one value shape per kind), `SubmissionReceived` (the event's data, without labels),
  `Submission` and the inbox's inputs.
- `shared/actions.ts`: `forms.submissions.read` and `forms.submissions.delete` (editors have both; the AI neither),
  and the AI's own `forms.ai.read` and `forms.ai.triage` (granted to `ai`).
- `shared/settings.ts`: the setting `aiAnswers` (off by default): whether the AI's tools may read the answers.
- `server/forms.sql.ts`: `forms_submissions` (answers as jsonb, the published version, the page's language, the
  contact through the field with purpose `email`, the page when it has an address, the IP as a keyed hash, the
  consent, when it was marked read, when its notification went to the email queue and when the sender's confirmation
  went), `forms_contracts` (a JSON Schema of the answers per published version, with each field's key, kind and choice
  keys) and `forms_challenges` (each answered proof-of-work challenge's salt, until it would have run out).
- `server/altcha.ts` (batch FO7): `newChallenge` (an ALTCHA challenge signed with a keyed hash of SHADE's secret,
  `CHALLENGE_MAX_NUMBER` 20 000, running out after 30 minutes) and `challengeAnswered` (the answer checked with
  `altcha-lib/v1`, then kept once, so it can't be sent again). The browser's solver is SHADE's own
  (`@shadestack/client/challenge`, and the island runtime's `callRoute` with `challenge`).
- `server/confirmation.ts` (batch FO1): `sendConfirmation`, the sender's confirmation when the form's `confirm` is on
  (`emailTemplates.confirmation`, editable on SHADE's Messages screen): a copy of the answers, free text cut to
  `PREVIEW_LENGTH` and `unlinked` (no address or host in it can become a link), and SHADE's confirm-your-address link
  (`links` purpose `confirm-address`, which confirms the contact) while the contact is unconfirmed; at most
  `CONFIRMATIONS_PER_HOUR` an hour per visitor key and per address. Sent after the answer, never holding it up.
- `server/submit.ts`: `submitForm` (public): only a published form and its fields by key, each value checked against
  its kind (messages in the page's language, `locales/`); `isSpam` and `SPAM_CHECK_RATE_LIMIT`; the consent text
  must be the form's in one of its languages; `findOrAddContact` for the `email` answer (unconfirmed); stores, audits
  `forms.submit` and emits `forms.submission.received` in one transaction; emails the form's addresses after the answer.
- `server/contract.ts`: `answersSchema` and `contractOf` (Zod's `toJSONSchema`), `keepContract` (on the publish event
  and at the first submission of a version), `checkFormSave` (keys unique and not `form`, `website`, `consent` or
  `language`; one field per purpose; choices for a choice) and `checkFormPublish` (a published form's key stays; a
  key keeps its kind).
- `server/notify.ts`: the notification email (`emailTemplates.submission`, editable on SHADE's Messages screen),
  `notifyAddresses`, `answerText`.
- `server/channel.ts`: `tellChannels`, the message to the team's chats (SHADE decision 0013, batch FO6a): kind
  `submission` (the `channels` capability), sent in the submission's transaction to each channel an admin ticked
  `forms.submission` for; the form's title, when it was sent and a link to it in the inbox, in the site's language
  (`locales/`, `channels.submission.*`), never the answers.
- `server/inbox.ts`: `listSubmissions`, `listSubmissionForms` (deleted forms with submissions too), `markSubmission`,
  `countUnread`, `unreadInbox` (the newest 20 unread, for the admin's Inbox), `deleteSubmission`, `deleteSubmissions`, `exportSubmissions` (CSV by key, formula-safe through
  `csvCell`, audited `forms.submissions.export`).
- `server/routes.ts`: `POST /submit` (public, at `/api/v1/account/forms/submit`; dropped quietly without a good
  `altcha`), `GET /challenge` (public, a new proof-of-work challenge each time, 60 a minute per IP) and
  `GET /published/:key` (public, a
  published form by its key in `?language=`, as a frontend draws it: SHADE's lead site starter; cached a minute; never
  where submissions are emailed), the inbox's routes at `/api/packages/forms/*` (`GET /unread-count` and `GET /inbox`
  feed the admin's Inbox as the manifest's inbox source); the CSV route is `personal`: a
  signed-in session only, never a token.
- `server/sources.ts`: the data source `forms.forms` (published forms with their fields, or one by `form`) and
  `publishedFormByKey` (the public route's).
- `server/starters.ts`: the Form starter for the website editor, with a pick (SHADE decision 0012 point 26): added
  once per form, its `form` property the chosen form in `forms.forms`; its fields drawn from the source, each control
  named by its key with its purpose as `autocomplete`; sent with `callRoute` and `form: true`.
- `server/mcp.ts`: the AI's tools (E3b), read and triage only: `forms_list`, `forms_submissions`, `forms_submission`
  (which form, when, read or not, which fields were filled in; the answers only while `aiAnswers` is on, each such read
  audited as `forms.ai.answers`, the setting read at every call) and `forms_mark_read`.
- `admin/SubmissionsPage.vue` (the inbox, `/plugins/forms/submissions`: the list and the opened submission with its
  history, `admin/submission-history.ts`), `admin/UnreadWidget.vue` (the dashboard
  widget), `admin/locales/`.

## The submission contract

One event for every form, `forms.submission.received`: `{ id, form: { id, key, version }, language, answers: [{ key,
kind, role, value }], consent }`. A subscriber hears it in its manifest's `on` and filters on `form.key`; the JSON
Schema of `form.version`'s answers is in `forms_contracts`. Connecting a form to a module, or to a webhook with its
answers, per form in the admin waits until after SHADE 0.1.0.

## Tests

- `test/module.test.ts`: the loader's checks, the CSV route `personal`, its texts in English and Dutch.
- `test/server/submit.test.ts` (Postgres): answers by key in their kinds' shapes, the unconfirmed contact, the event,
  the contract and its JSON Schema, the notification email, the message to the team's chats (never the answers), refusals in the page's language, spam and drafts, the save
  and publish checks, finding and erasing a person's submissions; the proof-of-work (none, made up, or used twice:
  nothing kept); the sender's confirmation (a form without an email field can't ask for it, the copy cut and unlinked,
  the confirm link confirms the contact and is left out after) and its limit per visitor and per address.
- `test/testing/fixtures.ts`: `solvedChallenge` and `submitSolved`, a submission as a browser sends it.
- `test/server/inbox.test.ts` (Postgres): listing, read and unread, deleted forms, the CSV, permissions, retention;
  with the website module, "Sent from": a page with an address named, one without kept as none.
- `test/server/starters.test.ts`: the Form starter is a component the editor takes, sent by key with the page's id.
- `test/server/mcp.test.ts`: the AI's tools: no answers by default, the answers after an admin's opt-in with each read
  audited, hidden again after opting out, marking read.
- `e2e/forms.spec.ts`: the inbox, the CSV from a session only, keys that follow labels until published; it answers
  the challenge as a browser does.
- `e2e/site/form.spec.ts`: a visitor sends the contact form from a page built with the Form starter, with that page's id.

## Releasing it
```
pnpm package                                     # dist/forms-<version>.shade-plugin.json
pnpm exec shade-module sign dist/forms-<version>.shade-plugin.json --name <key name> --key <private key file>
```

Anyone can build this module from its source and sign it with a key of their own; an instance trusts the keys its operator sets in `SHADE_TRUSTED_MODULE_KEYS`, or an admin approves the package.

See *Writing a module* in the SHADE docs, and *Forms* for what it does.
