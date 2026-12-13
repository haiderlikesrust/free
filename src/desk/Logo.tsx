import { BRAND } from './brand'

/** The Freewill bird: ink body, indigo wings. */
export function Logo() {
  return (
    <svg className="logo" viewBox="2 1 60 60" role="img" aria-label={`${BRAND.name} logo`}>
      <path d="M60 22 L51 17 L44 19 L38 26 L30 34 L6 52 L28 48 L42 42 L50 32 L52 25 Z" fill="currentColor" />
      <path d="M38 26 L8 10 L20 28 L30 34 Z" fill="#5c68f0" />
      <path d="M30 34 L12 34 L4 30 L20 28 Z" fill="#5c68f0" opacity="0.55" />
    </svg>
  )
}
