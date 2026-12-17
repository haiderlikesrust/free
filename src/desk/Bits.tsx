import { useState } from 'react'
import { ArrowUpRight, Check, Copy } from 'lucide-react'
import { BRAND } from './brand'

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }
  return (
    <button type="button" className="icon-btn" onClick={copy} aria-label={copied ? 'Copied' : label} title={copied ? 'Copied' : label}>
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}

/** The header's way to the account on X: its mark alone, named for screen readers and on hover. */
export function XLink() {
  return (
    <a className="nav-link x-link" href={`https://x.com/${BRAND.x}`} target="_blank" rel="noopener noreferrer" aria-label={`${BRAND.name} on X, @${BRAND.x} (opens in a new tab)`} title={`@${BRAND.x} on X`}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    </a>
  )
}

/** A link that leaves the site: opens in a new tab and says so. */
export function Out({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a className={`out ${className ?? ''}`} href={href} target="_blank" rel="noopener noreferrer">
      {children}<ArrowUpRight size={13} aria-hidden="true" /><span className="sr">(opens in a new tab)</span>
    </a>
  )
}
