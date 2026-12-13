import { useState } from 'react'
import { ArrowUpRight, Check, Copy } from 'lucide-react'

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

/** A link that leaves the site: opens in a new tab and says so. */
export function Out({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a className={`out ${className ?? ''}`} href={href} target="_blank" rel="noopener noreferrer">
      {children}<ArrowUpRight size={13} aria-hidden="true" /><span className="sr">(opens in a new tab)</span>
    </a>
  )
}
