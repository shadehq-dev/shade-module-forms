import { describe, expect, it } from 'vitest'
import { submissionHistory } from '../../admin/submission-history.ts'

const received = '2026-11-19T09:00:00.000Z'
const notified = '2026-11-19T09:00:02.000Z'
const read = '2026-11-19T10:30:00.000Z'

describe('a submission’s history in the inbox', () => {
  it('is only its arrival while no one was notified and it is new', () => {
    expect(submissionHistory({ createdAt: received, notifiedAt: null, readAt: null })).toEqual([{ key: 'received', at: received }])
  })

  it('tells the notification and the reading in time order', () => {
    expect(submissionHistory({ createdAt: received, notifiedAt: notified, readAt: read }).map(event => event.key)).toEqual(['received', 'notified', 'read'])
    // Read (by the AI's triage, say) before the mail queue took the notification.
    expect(submissionHistory({ createdAt: received, notifiedAt: read, readAt: notified }).map(event => event.key)).toEqual(['received', 'read', 'notified'])
  })
})
