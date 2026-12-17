import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copyHandoffSummary } from '../../src/handoff.ts'

test('copy handoff summary writes the exact prepared text to the clipboard', async () => {
  let copied = ''
  const summary = 'Issue: package has not arrived.\nNext: confirm delivery details.'
  await copyHandoffSummary(summary, async (value) => { copied = value })
  assert.equal(copied, summary)
})

test('copy handoff summary rejects empty text', async () => {
  await assert.rejects(() => copyHandoffSummary('  ', async () => {}), /no handoff summary/i)
})
