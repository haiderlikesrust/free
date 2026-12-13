import { useEffect, useRef, useState } from 'react'
import type { StrategyChange } from '@/types/engine'
import { BRAND } from './brand'

/** What a thought did to the running strategy, in words. */
export const CHANGE: Record<StrategyChange, string> = {
  new: 'Invented a new strategy',
  switched: 'Switched strategy',
  revised: 'Changed its strategy',
  kept: 'Kept its strategy',
  none: '',
}

/** Where a transaction, a wallet or the coin can be checked by anyone. */
export const txUrl = (sig: string) => `https://solscan.io/tx/${sig}`
export const accountUrl = (address: string) => `https://solscan.io/account/${address}`
export const tokenUrl = (mint: string) => `https://solscan.io/token/${mint}`
export const pumpUrl = (mint: string) => `https://pump.fun/coin/${mint}`

/** Gives the page the desk's light background and its own title while it is open. */
export function useDeskPage(title: string): void {
  useEffect(() => {
    document.documentElement.classList.add('desk-page')
    const before = document.title
    document.title = title
    return () => {
      document.documentElement.classList.remove('desk-page')
      document.title = before
    }
  }, [title])
}

/** True once the page has been scrolled: the header turns from see-through to frosted. */
export function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return scrolled
}

/** A number that eases to each new value instead of jumping. */
export function useEased(value: number): number {
  const [shown, setShown] = useState(value)
  const current = useRef(value)
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    const step = () => {
      const gap = value - current.current
      if (still || !Number.isFinite(gap) || Math.abs(gap) <= Math.max(1e-9, Math.abs(value) * 1e-4)) {
        current.current = value
        setShown(value)
        return
      }
      current.current += gap * 0.16
      setShown(current.current)
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return shown
}

/**
 * Which way a number last moved, and a counter that changes with every move. Put the counter in
 * a key and the direction in a class: the element restarts its flash each time the value changes.
 */
export function useTick(value: number): { tick: '' | 'up' | 'down'; n: number } {
  const [state, setState] = useState<{ value: number; tick: '' | 'up' | 'down'; n: number }>({ value, tick: '', n: 0 })
  if (value !== state.value) {
    setState({ value, tick: state.value && value ? (value > state.value ? 'up' : 'down') : '', n: state.n + 1 })
  }
  return { tick: state.tick, n: state.n }
}

export const pageTitle = (suffix?: string) => (suffix ? `${suffix} · ${BRAND.name}` : `${BRAND.name} · ${BRAND.tagline}`)
