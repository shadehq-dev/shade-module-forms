import { createEntry, publishEntry, type ServiceContext } from '@shadestack/module-sdk/server'

/**
 * The site tests' content (SHADE's site-server.ts runs it once the API has loaded this package; the module is on): a
 * published contact form, which the website module's site seed then puts on a page of its own with the Form starter
 * (`/forms-form-contact`, SHADE decision 0012 point 26: a starter with a pick, added once per form).
 */
export async function seedSite(ctx: ServiceContext): Promise<void> {
  const form = await createEntry(ctx, 'forms-forms', { data: {
    title: 'Contact',
    key: 'contact',
    fields: [
      { label: 'Naam', kind: 'text', key: 'naam', role: 'name', required: true },
      { label: 'E-mail', kind: 'email', key: 'e-mail', role: 'email', required: true },
      { label: 'Onderwerp', kind: 'radio', key: 'onderwerp', required: true, choices: [{ label: 'Reparatie', key: 'reparatie' }, { label: 'Vraag', key: 'vraag' }] },
      { label: 'Bericht', kind: 'textarea', key: 'bericht', help: 'Zo kort als je wilt' }
    ],
    submitLabel: 'Verstuur',
    successMessage: 'Bedankt, we antwoorden snel.',
    consent: 'Ik ga akkoord met de privacyverklaring.'
  } })
  await publishEntry(ctx, 'forms-forms', form.id, {})
}
