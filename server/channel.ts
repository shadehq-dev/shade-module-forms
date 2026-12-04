import { messages, readSiteSettings, sendChannelMessage, type ServiceContext } from '@shadestack/module-sdk/server'
import type { PublishedForm } from '../shared/schema.ts'

/*
 * The team's chats (SHADE decision 0013, batch FO6a): a submission tells each channel an admin ticked `forms.submission`
 * for that a form was sent, with when and a link to it in the inbox. Never the answers: they are visitors' personal
 * data, and a chat keeps them out of SHADE's reach. In the site's language; its texts are `channels.submission.…` in
 * `locales/`.
 */

/** The kind of message this module sends (its `channels` capability). */
export const SUBMISSION_KIND = 'submission'

/** Sends the message in the submission's transaction (`ctx` holds it), so it goes only once the submission is kept. */
export async function tellChannels(ctx: ServiceContext, form: Pick<PublishedForm, 'id' | 'title'>, sentAt: Date): Promise<void> {
  const site = await readSiteSettings(ctx.db)
  const m = await messages(ctx, site.languages.default)
  const when = new Intl.DateTimeFormat(m.language, { dateStyle: 'medium', timeStyle: 'short', timeZone: site.timeZone }).format(sentAt)
  await sendChannelMessage(ctx, SUBMISSION_KIND, {
    layout: 'detailed',
    title: m.t('channels.submission.title', { form: form.title }),
    status: 'info',
    fields: [{ label: m.t('channels.submission.form'), value: form.title }, { label: m.t('channels.submission.sent'), value: when }],
    ...(ctx.adminUrl ? { link: { label: m.t('channels.submission.open'), url: `${ctx.adminUrl.replace(/\/+$/, '')}/plugins/forms/submissions?form=${form.id}` } } : {})
  })
}
