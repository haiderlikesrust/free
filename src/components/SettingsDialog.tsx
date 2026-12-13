import { useState } from 'react'
import { RotateCcw, ShieldCheck } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { SimulationSettings } from '@/types/simulation'

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: SimulationSettings
  onSave: (settings: SimulationSettings) => void
  onReset: () => void
}

export function SettingsDialog({ open, onOpenChange, settings, onSave, onReset }: SettingsDialogProps) {
  const [draft, setDraft] = useState(settings)
  const [error, setError] = useState('')
  const [confirmReset, setConfirmReset] = useState(false)

  const numberField = (field: keyof SimulationSettings, value: string) => {
    setDraft((current) => ({ ...current, [field]: Number(value) }))
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(draft.targetWallet)) {
      setError('Enter a valid base58 Solana wallet address (32–44 characters).')
      return
    }
    if (draft.retainer < 0 || draft.maxPosition <= 0 || draft.maxPosition > 8) {
      setError('Retainer must be positive and the dev-buy cap cannot exceed 8 SOL.')
      return
    }
    onSave({ ...draft, targetWallet: draft.targetWallet.trim() })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="settings-dialog" showCloseButton>
        <DialogHeader>
          <p className="section-label">PAPER PROTOCOL</p>
          <DialogTitle>Mirror settings</DialogTitle>
          <DialogDescription>Configure synthetic execution. These controls never sign or broadcast a transaction.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit}>
          <div className="settings-body">
            <label className="field full-field">
              <span>Target wallet <small>public address only</small></span>
              <input
                className="mono"
                value={draft.targetWallet}
                onChange={(event) => setDraft((current) => ({ ...current, targetWallet: event.target.value }))}
                spellCheck={false}
                autoComplete="off"
                required
              />
            </label>
            <div className="settings-grid">
              <label className="field">
                <span>Dev-buy cap <small>max 8 SOL</small></span>
                <div className="number-input"><input type="number" min="0.5" max="8" step="0.1" value={draft.maxPosition} onChange={(event) => numberField('maxPosition', event.target.value)} required /><b>SOL</b></div>
              </label>
              <label className="field">
                <span>Treasury retainer</span>
                <div className="number-input"><input type="number" min="0" max="50" step="0.1" value={draft.retainer} onChange={(event) => numberField('retainer', event.target.value)} required /><b>SOL</b></div>
              </label>
              <label className="field">
                <span>Chip size</span>
                <div className="number-input"><input type="number" min="10" max="50" step="5" value={draft.chipPercent} onChange={(event) => numberField('chipPercent', event.target.value)} required /><b>%</b></div>
              </label>
              <label className="field">
                <span>First profit target</span>
                <div className="number-input"><input type="number" min="5" max="100" step="5" value={draft.firstTarget} onChange={(event) => numberField('firstTarget', event.target.value)} required /><b>%</b></div>
              </label>
            </div>
            <div className="setting-row">
              <div><strong>Automatic synthetic mirrors</strong><span>Create a paper position for each simulated target event.</span></div>
              <button type="button" role="switch" aria-checked={draft.autoMirror} className={`switch-control ${draft.autoMirror ? 'on' : ''}`} onClick={() => setDraft((current) => ({ ...current, autoMirror: !current.autoMirror }))}><span /></button>
            </div>
            <div className="setting-row speed-row">
              <div><strong>Simulation speed</strong><span>Controls market ticks, not real blockchain data.</span></div>
              <div className="speed-options">
                {[1, 4, 12].map((speed) => <button type="button" key={speed} className={draft.speed === speed ? 'active' : ''} onClick={() => setDraft((current) => ({ ...current, speed }))}>{speed}×</button>)}
              </div>
            </div>
            <div className="paper-assurance"><ShieldCheck size={17} /><span>Paper-only environment. No RPC broadcaster, private key, seed phrase, or real swap route is included.</span></div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="reset-zone">
              {!confirmReset ? (
                <button type="button" className="text-button danger-text" onClick={() => setConfirmReset(true)}><RotateCcw size={14} /> Reset paper simulation</button>
              ) : (
                <div className="reset-confirm"><span>Reset all positions, fees and burns?</span><button type="button" onClick={() => { onReset(); onOpenChange(false) }}>Yes, reset</button><button type="button" onClick={() => setConfirmReset(false)}>Cancel</button></div>
              )}
            </div>
          </div>
          <DialogFooter className="settings-footer">
            <button type="button" className="button secondary" onClick={() => onOpenChange(false)}>Cancel</button>
            <button type="submit" className="button primary">Save rules</button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
