import { expect, test } from '@playwright/test'
import { expectAccessible } from '@shadestack/e2e/a11y'

test('sends the contact form by its fields\' keys from a page built with the Form starter, with consent', async ({ page }) => {
  // The page's clock, so the time a person takes to fill in the form passes at once.
  await page.clock.install()
  await page.goto('/forms-form-contact')
  // Each field with its label above it, and what it is for (WCAG 1.3.5).
  const name = page.getByRole('textbox', { name: 'Naam' })
  await expect(name).toHaveAttribute('name', 'naam')
  await expect(name).toHaveAttribute('autocomplete', 'name')
  await expect(page.getByRole('textbox', { name: 'E-mail' })).toHaveAttribute('autocomplete', 'email')
  await expect(page.getByRole('group', { name: 'Onderwerp' })).toBeVisible()
  await expectAccessible(page)

  await name.fill('Ann')
  await page.getByRole('textbox', { name: 'E-mail' }).fill('ann@example.org')
  await page.getByRole('radio', { name: 'Vraag' }).check()
  await page.getByRole('textbox', { name: 'Bericht' }).fill('Hoe laat gaat de brug open?')
  await page.clock.fastForward(3100)
  // Not ticking the consent box: the browser keeps it from being sent.
  await page.getByRole('button', { name: 'Verstuur' }).click()
  await expect(page.getByText('Bedankt, we antwoorden snel.')).toBeHidden()
  await page.getByRole('checkbox', { name: 'Ik ga akkoord met de privacyverklaring.' }).check()
  const sent = page.waitForResponse(response => response.url().endsWith('/api/v1/account/forms/submit'))
  await page.getByRole('button', { name: 'Verstuur' }).click()
  expect((await sent).status()).toBe(200)
  // With the page it was sent from, for the inbox's "Sent from".
  expect((await sent).request().postDataJSON()).toMatchObject({ pageId: expect.stringMatching(/^[0-9a-f-]{36}$/) })
  await expect(page.getByText('Bedankt, we antwoorden snel.')).toBeVisible()
  // Sent, with its thanks showing, the form meets WCAG 2.1 AA (decision 0015).
  await expectAccessible(page)
})
