/**
 * Everything Astra writes is printed on a public page next to real trades, so its words pass
 * this check first. Links, handles and addresses are cut out. A sentence that promises a price
 * or tells people to buy or hold is withheld whole.
 */

const LINK = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|fun|io|xyz|org|net|gg|app|me|co|ai|finance|exchange|trade|link|site|club|vip|top|lol|live|pro|bot)\b(?:\/\S*)?/gi
const HANDLE = /(^|[\s(])@[a-z0-9_]{2,}/gi
const ADDRESS = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g

const PROMISES: RegExp[] = [
  /\bguarantee[ds]?\b/i,
  /\brisk[- ]?free\b/i,
  /\b(?:can(?:no|')?t|cannot|won'?t|will not|never) (?:lose|fail|go down|drop|dump)\b/i,
  /\b(?:will|going to|gonna|about to|could|can|easy|next|a) \d+\s?x\b/i,
  /\b\d+\s?x (?:soon|incoming|potential|gem|from here|gains?|returns?|profits?)\b/i,
  /\bto the moon\b|\bmoon(?:ing|shot)\b|\bwill moon\b/i,
  /\b(?:will|going to|gonna|about to|bound to|sure to) (?:pump|rip|explode|skyrocket|double|triple|go up|rise|recover|bounce|rally|fly|run)\b/i,
  /\bprice (?:target|prediction)\b|\bis going (?:up|higher)\b/i,
  /\b(?:easy|free|safe) (?:money|profits?|gains?)\b|\bsure thing\b/i,
]

const CALLS: RegExp[] = [
  /\bbuy (?:now|today|the dip|before)\b|\bape in\b|\bload up\b|\bget in (?:now|early)\b/i,
  /\bdon'?t sell\b|\bdo not sell\b|\bnever sell\b|\bhodl\b|\bhold (?:tight|strong|on)\b|\bdiamond hands\b/i,
  /\blast chance\b|\bdon'?t miss\b|\bfomo\b/i,
  /\byou should (?:buy|hold|sell)\b/i,
]

export const WITHHELD = 'Astra’s comment was withheld by the text check.'

export interface CheckedText {
  text: string
  /** What was cut or why it was withheld; empty when the text passed untouched. */
  problems: string[]
}

export function checkPublicText(raw: string, max: number): CheckedText {
  const problems: string[] = []
  let text = raw
  const strip = (pattern: RegExp, what: string, keep = '') => {
    const next = text.replace(pattern, keep)
    if (next !== text) problems.push(what)
    text = next
  }
  strip(LINK, 'a link')
  strip(HANDLE, 'a handle', '$1')
  strip(ADDRESS, 'an address')
  text = text.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim()

  if (PROMISES.some((p) => p.test(text))) return { text: WITHHELD, problems: [...problems, 'a price promise'] }
  if (CALLS.some((p) => p.test(text))) return { text: WITHHELD, problems: [...problems, 'a call to buy or hold'] }
  return { text: text.slice(0, max), problems }
}
