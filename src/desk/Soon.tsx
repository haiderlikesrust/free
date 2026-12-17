import { Link } from 'react-router'
import { ArrowRight } from 'lucide-react'
import { Out, XLink } from './Bits'
import { BRAND } from './brand'
import { Logo } from './Logo'
import { Sky } from './Sky'

/** The desk before there is a coin: no market, no numbers, only that it has not launched. */
export function Soon() {
  return (
    <div className="desk soon">
      <header className="top">
        <Link to="/" className="brand" aria-label={`${BRAND.name}, home`}><Logo /><strong>{BRAND.name}</strong><span>{BRAND.tagline}</span></Link>
        <div className="top-right"><XLink /></div>
      </header>
      <section className="how-hero night">
        <Sky star={[0.87, 0.24]} narrow={[0.85, 34]} seed={42} awake />
        <h1>The coin hasn’t launched yet.</h1>
        <p>When it does, this page becomes the live desk by itself: the chart, every move Astra makes, and the reason for each one.</p>
        <div className="soon-links">
          <Link to="/how" className="btn">How it works<ArrowRight size={15} aria-hidden="true" /></Link>
          <Out href={`https://x.com/${BRAND.x}`}>Follow @{BRAND.x} on X</Out>
        </div>
      </section>
    </div>
  )
}
