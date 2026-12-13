import { useCallback, useEffect, useState } from 'react'
import {
  advanceSimulation,
  createInitialState,
  DEFAULT_SETTINGS,
  mirrorDeployment,
} from '@/lib/simulation'
import type { SimulationSettings, SimulationState } from '@/types/simulation'

const STORAGE_KEY = 'bwam-mirror-paper-v1'

function loadState(): SimulationState {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (!stored) return createInitialState()
    const parsed = JSON.parse(stored) as SimulationState
    if (!Array.isArray(parsed.positions) || !parsed.settings || !Number.isFinite(parsed.treasury)) {
      return createInitialState()
    }
    return {
      ...parsed,
      settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
      running: false,
    }
  } catch {
    return createInitialState()
  }
}

export function useSimulation() {
  const [state, setState] = useState<SimulationState>(loadState)

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  }, [state])

  useEffect(() => {
    if (!state.running) return
    const delay = state.settings.speed === 12 ? 450 : state.settings.speed === 4 ? 1000 : 2400
    const interval = window.setInterval(() => setState((current) => advanceSimulation(current)), delay)
    return () => window.clearInterval(interval)
  }, [state.running, state.settings.speed])

  const toggleRunning = useCallback(() => {
    setState((current) => ({ ...current, running: !current.running }))
  }, [])

  const mirrorNow = useCallback(() => {
    setState((current) => mirrorDeployment(current))
  }, [])

  const updateSettings = useCallback((settings: SimulationSettings) => {
    setState((current) => ({
      ...current,
      settings: {
        ...settings,
        retainer: Math.max(0, Math.min(50, settings.retainer)),
        maxPosition: Math.max(0.5, Math.min(8, settings.maxPosition)),
        chipPercent: Math.max(10, Math.min(50, settings.chipPercent)),
        firstTarget: Math.max(5, Math.min(100, settings.firstTarget)),
      },
    }))
  }, [])

  const setSpeed = useCallback((speed: number) => {
    setState((current) => ({ ...current, settings: { ...current.settings, speed } }))
  }, [])

  const reset = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY)
    setState(createInitialState())
  }, [])

  return { state, toggleRunning, mirrorNow, updateSettings, setSpeed, reset }
}
