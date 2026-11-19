import type { Submission } from '../shared/schema.ts'

/**
 * What happened to a submission, for the inbox's `Timeline` (admin patterns, AP4): received, the notification email
 * handed to the email queue, and marked read. Oldest first; a step without a time didn't happen (no one to notify, or
 * still new). The screen gives each kind its words.
 */
export type SubmissionEvent = { key: 'received' | 'notified' | 'read', at: string }

export function submissionHistory(submission: Pick<Submission, 'createdAt' | 'notifiedAt' | 'readAt'>): SubmissionEvent[] {
  const events: SubmissionEvent[] = [{ key: 'received', at: submission.createdAt }]
  if (submission.notifiedAt) events.push({ key: 'notified', at: submission.notifiedAt })
  if (submission.readAt) events.push({ key: 'read', at: submission.readAt })
  // Stable, so equal times keep the order above.
  return events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}
