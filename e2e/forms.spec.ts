import { createHash } from 'node:crypto'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { openSection, setUpEmail } from '@shadestack/e2e/helpers'

/** Switched on: email must be set up first, as the notification needs it. */
async function switchOn(request: APIRequestContext) {
  await setUpEmail(request)
  expect((await request.put('/api/plugins/catalog/forms/enabled', { data: { enabled: true } })).ok()).toBe(true)
}

/** The answer to the plugin's proof-of-work challenge (FO7, ALTCHA), worked out as a browser does. */
async function solved(request: APIRequestContext): Promise<string> {
  const challenge = await (await request.get('/api/v1/account/forms/challenge')).json() as { algorithm: string, challenge: string, maxnumber: number, salt: string, signature: string }
  for (let number = 0; number <= challenge.maxnumber; number++) {
    if (createHash('sha256').update(`${challenge.salt}${number}`).digest('hex') === challenge.challenge) return btoa(JSON.stringify({ ...challenge, number, maxnumber: undefined }))
  }
  throw new Error('The challenge has no solution')
}

/** A form built and published through the collection API. */
async function publishedForm(request: APIRequestContext, title: string) {
  const created = await (await request.post('/api/collections/forms-forms', { data: { data: {
    title,
    key: title.toLowerCase().replaceAll(' ', '-'),
    fields: [{ label: 'Naam', kind: 'text', key: 'naam', required: true }, { label: 'E-mail', kind: 'email', key: 'e-mail', role: 'email', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  expect((await request.post(`/api/collections/forms-forms/${created.id}/publish`, { data: {} })).ok()).toBe(true)
  return created.id
}

test('reads, downloads and deletes form submissions in the inbox', async ({ page }) => {
  await switchOn(page.request)
  const id = await publishedForm(page.request, `Inschrijving ${Date.now()}`)
  // A visitor's submission through the public route, by the fields' keys.
  const sent = await page.request.post('/api/v1/account/forms/submit', { data: { 'form': id, 'naam': 'Ann', 'e-mail': 'ann@example.test', 'elapsedMs': 9000, 'altcha': await solved(page.request) } })
  expect(sent.ok()).toBe(true)

  const listed = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/plugins/forms/forms/${id}/submissions`)
  await page.goto(`/plugins/forms/submissions?form=${id}`)
  expect((await listed).ok()).toBe(true)
  const row = page.getByRole('row', { name: /ann@example\.test/ })
  await expect(row).toContainText('Ann')
  await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', `/api/plugins/forms/forms/${id}/submissions.csv`)
  const csv = await (await page.request.get(`/api/plugins/forms/forms/${id}/submissions.csv`)).text()
  expect(csv).toContain('Sent,Naam,E-mail')

  // New until read, counted in the sidebar (in Content) and in its one Inbox row, answered by email.
  await expect(row.getByText('New', { exact: true })).toBeVisible()
  const work = await openSection(page, 'Content')
  await expect(work.getByRole('link', { name: /Form submissions/ })).toContainText(/\d/)
  await page.getByTestId('view-back').click()
  // Content's row shows a dot, with no number, and says that something waits inside it.
  await expect(page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true })).toHaveAccessibleDescription('Something is waiting inside')
  await expect(page.getByTestId('work-nav').getByRole('link', { name: /^Inbox/ })).toContainText(/\d/)
  // The top bar's bell names the source and opens the Inbox at it, closing as it goes; a row opens its form.
  const bell = page.getByTestId('top-bar-waiting')
  await expect(bell).toHaveAccessibleName(/^What waits: \d+$/)
  await bell.click()
  const waiting = page.getByRole('dialog', { name: 'What waits' })
  await waiting.getByRole('link', { name: /Form submissions/ }).click()
  await expect(waiting).toBeHidden()
  await expect(page).toHaveURL(/\/inbox\?source=forms(%3A|:)submissions$/)
  await expect(page.getByTestId('inbox-see-all')).toHaveAttribute('href', '/plugins/forms/submissions')
  await page.getByTestId('inbox-list').getByRole('link', { name: /ann@example\.test/ }).first().click()
  await expect(page).toHaveURL(new RegExp(`/plugins/forms/submissions\\?form=${id}$`))
  await page.goto(`/plugins/forms/submissions?form=${id}`)
  await expect(row.getByRole('link', { name: 'Reply by email' })).toHaveAttribute('href', /^mailto:ann%40example\.test\?subject=Re%3A%20/)
  await row.getByRole('button', { name: 'Mark as read' }).click()
  await expect(row.getByText('New', { exact: true })).toHaveCount(0)

  // Opened beside the list: every answer, and what happened to it.
  await row.getByRole('cell').nth(1).click()
  const detail = page.getByTestId('forms-submission-detail')
  await expect(detail).toContainText('ann@example.test')
  await expect(detail.getByRole('listitem').filter({ hasText: 'Received' })).toBeVisible()
  await expect(detail.getByRole('listitem').filter({ hasText: 'Marked as read' })).toBeVisible()
  await page.keyboard.press('Escape')

  await row.getByRole('button', { name: 'Delete this submission' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Submission deleted').first()).toBeVisible()
  await expect(row).toHaveCount(0)
})

test('takes the CSV from a signed-in session only, never from a token (decision 0010 point 14)', async ({ page }) => {
  await switchOn(page.request)
  const id = await publishedForm(page.request, `Export ${Date.now()}`)
  const created = await page.request.post('/api/tokens', { data: { name: `csv ${Date.now()}`, kind: 'automation', actions: ['plugins.read'], expiresAt: new Date(Date.now() + 86_400_000).toISOString() } })
  expect(created.ok()).toBe(true)
  const { raw } = await created.json() as { raw: string }
  // Without the session cookie: a token alone, which every other session route of a plugin takes.
  const byToken = await page.request.fetch(`/api/plugins/forms/forms/${id}/submissions.csv`, { headers: { authorization: `Bearer ${raw}`, cookie: '' } })
  expect(byToken.status()).toBe(401)
  expect((await page.request.get(`/api/plugins/forms/forms/${id}/submissions.csv`)).ok()).toBe(true)
})

test('builds a form whose keys follow their labels until it is published, and then stay', async ({ page }) => {
  await switchOn(page.request)
  const stamp = Date.now()
  const created = await (await page.request.post('/api/collections/forms-forms', { data: { data: { title: `Vragen ${stamp}`, key: `vragen-${stamp}`, fields: [] } } })).json() as { id: string }
  await page.goto(`/collections/forms-forms/${created.id}`)
  await page.getByRole('button', { name: 'Add field' }).click()
  await page.getByRole('textbox', { name: /^Label\*?$/ }).fill('Welke fiets?')
  await expect(page.getByRole('textbox', { name: /^Key\*?$/ }).last()).toHaveValue('welke-fiets')
  // Choices only matter for a choice (showIf in an entry form's repeater item).
  await expect(page.getByRole('button', { name: 'Add choice' })).toHaveCount(0)
  await page.getByRole('combobox', { name: /^Type\*?$/ }).click()
  await page.getByRole('option', { name: 'Choice of buttons', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Add choice' })).toBeVisible()
  await page.getByRole('combobox', { name: /^Type\*?$/ }).click()
  await page.getByRole('option', { name: 'Short text', exact: true }).click()
  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText(/Published/).first()).toBeVisible()

  // Published: renaming the label keeps the key others know the answer by.
  await page.reload()
  await page.getByRole('button', { name: 'Welke fiets?', exact: true }).click()
  await page.getByRole('textbox', { name: /^Label\*?$/ }).fill('Wat voor fiets?')
  await expect(page.getByRole('textbox', { name: /^Key\*?$/ }).last()).toHaveValue('welke-fiets')
})
