import { useState } from 'react';
import { theme, hexA } from '../theme/tokens';
import { useKegs, type Keg, type TapLine } from '../hooks/useKegs';
import { useAssignableBatches } from '../hooks/useBrewery';

/**
 * On Tap — the glanceable "what's pouring now" board, as a GlassHaus view
 * alongside Tanks/Kegs/Brew Day. Mirrors the standalone bar-top kiosk
 * (kegs service /taplist) but rendered natively in the app's design system so
 * it works over Tailscale (no cross-port iframe) and matches the theme.
 *
 * A tap's beer comes from EITHER its tracked keg (current_keg) OR a guest beer
 * set directly on the tap (guest_*) — a beer not in the keg fleet (guest keg,
 * commercial, donation, untracked homebrew). The "＋ Add beer" button sets a
 * guest via the setGuest tap action.
 * Coming Soon = Brewfather Fermenting/Conditioning batches (useAssignableBatches).
 */

// Unified beer shape a tap card renders, resolved from a keg or a guest line.
interface OnTapBeer {
  tap: number;
  name: string;
  style: string | null;
  abv: number | null;
  srm: number | null;
  ibu: number | null;
  fg: number | null;
  source: 'keg' | 'guest';
}

function resolveBeer(t: TapLine, kegById: Map<string, Keg>): OnTapBeer | null {
  if (t.current_keg) {
    const k = kegById.get(t.current_keg);
    if (!k) return null;
    return {
      tap: t.tap, source: 'keg',
      name: k.beer_batch || k.label || `Tap ${t.tap}`,
      style: k.beer_style ?? null, abv: k.beer_abv ?? null,
      srm: k.beer_srm ?? null, ibu: k.beer_ibu ?? null, fg: k.beer_fg ?? null,
    };
  }
  if (t.guest_beer) {
    return {
      tap: t.tap, source: 'guest',
      name: t.guest_beer, style: t.guest_style ?? null, abv: t.guest_abv ?? null,
      srm: t.guest_srm ?? null, ibu: t.guest_ibu ?? null, fg: t.guest_fg ?? null,
    };
  }
  return null;
}

export function TapListView() {
  const { kegs, taps, error, loading, tapAction, reload } = useKegs();
  const coming = useAssignableBatches();
  const [adding, setAdding] = useState<number | null>(null); // tap# the modal is targeting

  if (loading) return <Center>loading taps…</Center>;
  if (error) return <Center><span style={{ color: theme.color.red }}>Keg service unreachable: {error}</span></Center>;

  const kegById = new Map<string, Keg>(kegs.map((k) => [k.id, k]));
  const onTap = taps
    .map((t) => resolveBeer(t, kegById))
    .filter((b): b is OnTapBeer => b != null)
    .sort((a, b) => a.tap - b.tap);

  // Empty taps (no keg, no guest) — candidates for adding a guest beer.
  const emptyTaps = taps.filter((t) => !t.current_keg && !t.guest_beer).map((t) => t.tap).sort((a, b) => a - b);
  const allTapNos = taps.map((t) => t.tap).sort((a, b) => a - b);

  async function clearGuest(tap: number) {
    await tapAction(tap, 'clearGuest');
    reload();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, height: '100%', overflowY: 'auto', paddingBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <h2 style={{ margin: 0, fontFamily: theme.font.sans, fontSize: 16, fontWeight: 700, color: theme.color.text }}>🍺 On Tap</h2>
        <span style={{ fontFamily: theme.font.mono, fontSize: 11, color: theme.color.textDim }}>{onTap.length} pouring</span>
        <button
          onClick={() => setAdding(emptyTaps[0] ?? allTapNos[0] ?? 1)}
          style={{
            marginLeft: 'auto', fontFamily: theme.font.sans, fontSize: 12, fontWeight: 600,
            color: theme.color.cyan, background: hexA(theme.color.cyan, 0.1),
            border: `1px solid ${hexA(theme.color.cyan, 0.4)}`, borderRadius: theme.radius.sm,
            padding: '5px 12px', cursor: 'pointer',
          }}
        >＋ Add beer</button>
      </div>

      {onTap.length === 0 ? (
        <Center>Nothing on tap. Use “＋ Add beer” to put a beer up.</Center>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
          {onTap.map((b) => (
            <TapCard key={b.tap} beer={b} onClearGuest={b.source === 'guest' ? () => clearGuest(b.tap) : undefined} />
          ))}
        </div>
      )}

      {coming.length > 0 && (
        <div style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontFamily: theme.font.sans, fontSize: 13, fontWeight: 700, color: theme.color.textLabel }}>Coming Soon</h3>
            <span style={{ fontFamily: theme.font.mono, fontSize: 10, color: theme.color.textFaint }}>fermenting / conditioning</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            {coming.map((b) => (
              <div key={b.batchNo} style={{
                border: `1px solid ${theme.color.panelBorder}`, background: theme.color.inset,
                borderRadius: theme.radius.md, padding: '10px 12px',
              }}>
                <div style={{ fontFamily: theme.font.sans, fontSize: 13, fontWeight: 600, color: theme.color.text, marginBottom: 2 }}>{b.name}</div>
                <div style={{ fontFamily: theme.font.mono, fontSize: 10, color: theme.color.textDim, textTransform: 'lowercase' }}>{b.status || '—'}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {adding != null && (
        <AddBeerModal
          tapOptions={allTapNos}
          defaultTap={adding}
          onClose={() => setAdding(null)}
          onSave={async (tap, beer) => {
            const r = await tapAction(tap, 'setGuest', { beer });
            if (r?.ok !== false) { reload(); setAdding(null); }
            return r;
          }}
        />
      )}
    </div>
  );
}

// Stat chip — mirrors the kiosk's .chip (value over a small uppercase label).
function Chip({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <span style={{
      display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
      background: hexA(theme.color.text, 0.05), border: `1px solid ${theme.color.panelBorder}`,
      borderRadius: theme.radius.sm, padding: '3px 8px', lineHeight: 1.1,
    }}>
      <b style={{ fontFamily: theme.font.mono, fontSize: 13, fontWeight: 700, color: theme.color.text, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <i style={{ fontSize: 9, letterSpacing: 1, color: theme.color.textFaint, textTransform: 'uppercase', fontStyle: 'normal', marginTop: 1 }}>{label}</i>
    </span>
  );
}

function TapCard({ beer, onClearGuest }: { beer: OnTapBeer; onClearGuest?: () => void }) {
  const accent = theme.color.green;
  const abv = beer.abv != null ? `${beer.abv.toFixed(1)}%` : null;
  const ibu = beer.ibu != null ? String(Math.round(beer.ibu)) : null;
  const srm = beer.srm != null ? String(Math.round(beer.srm)) : null;
  const fg = beer.fg != null ? beer.fg.toFixed(3) : null;

  return (
    <div style={{
      position: 'relative',
      border: `1px solid ${hexA(accent, 0.4)}`,
      background: `linear-gradient(160deg, ${hexA(accent, 0.08)}, ${theme.color.inset})`,
      borderRadius: theme.radius.lg,
      padding: '16px 18px',
      display: 'flex', flexDirection: 'column', gap: 8, minHeight: 118,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{
          fontFamily: theme.font.mono, fontSize: 11, fontWeight: 700, color: accent,
          border: `1px solid ${hexA(accent, 0.5)}`, borderRadius: theme.radius.sm, padding: '1px 7px',
        }}>TAP {beer.tap}</span>
        {beer.source === 'guest' && (
          <span style={{ fontFamily: theme.font.mono, fontSize: 9, letterSpacing: 1, color: theme.color.amber, textTransform: 'uppercase' }}>guest</span>
        )}
        {onClearGuest && (
          <button
            onClick={onClearGuest}
            title="Pull this guest beer off the tap"
            style={{
              marginLeft: 'auto', fontFamily: theme.font.mono, fontSize: 10, color: theme.color.textDim,
              background: 'transparent', border: `1px solid ${theme.color.panelBorder}`,
              borderRadius: theme.radius.sm, padding: '1px 7px', cursor: 'pointer',
            }}
          >clear</button>
        )}
      </div>
      <div style={{ fontFamily: theme.font.sans, fontSize: 20, fontWeight: 700, color: theme.color.text, lineHeight: 1.15 }}>{beer.name}</div>
      {beer.style && <div style={{ fontFamily: theme.font.sans, fontSize: 13, color: theme.color.textDim, marginTop: -2 }}>{beer.style}</div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 'auto' }}>
        <Chip label="ABV" value={abv} />
        <Chip label="IBU" value={ibu} />
        <Chip label="SRM" value={srm} />
        <Chip label="FG" value={fg} />
      </div>
    </div>
  );
}

// Guest-beer entry modal — puts a beer NOT in the keg system directly on a tap.
function AddBeerModal({
  tapOptions, defaultTap, onClose, onSave,
}: {
  tapOptions: number[];
  defaultTap: number;
  onClose: () => void;
  onSave: (tap: number, beer: Record<string, string>) => Promise<{ ok?: boolean; error?: string } | undefined>;
}) {
  const [tap, setTap] = useState(defaultTap);
  const [name, setName] = useState('');
  const [style, setStyle] = useState('');
  const [abv, setAbv] = useState('');
  const [ibu, setIbu] = useState('');
  const [srm, setSrm] = useState('');
  const [fg, setFg] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (!name.trim()) { setErr('Beer name is required'); return; }
    setErr(null); setBusy(true);
    try {
      const r = await onSave(tap, { name: name.trim(), style, abv, ibu, srm, fg });
      if (r?.ok === false) setErr(r.error || 'Failed to save');
    } finally { setBusy(false); }
  }

  const field = (label: string, value: string, set: (v: string) => void, opts: { placeholder?: string; wide?: boolean } = {}) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: opts.wide ? '1 1 100%' : '1 1 45%' }}>
      <span style={{ fontFamily: theme.font.mono, fontSize: 10, letterSpacing: 1, color: theme.color.textDim, textTransform: 'uppercase' }}>{label}</span>
      <input
        value={value} onChange={(e) => set(e.target.value)} placeholder={opts.placeholder}
        style={{
          fontFamily: theme.font.sans, fontSize: 14, color: theme.color.text,
          background: theme.color.inset, border: `1px solid ${theme.color.panelBorder}`,
          borderRadius: theme.radius.sm, padding: '7px 10px',
        }}
      />
    </label>
  );

  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.6)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
    }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        width: 'min(440px, 100%)', background: theme.color.bgBase ?? '#0b1017',
        border: `1px solid ${theme.color.panelBorderHi}`, borderRadius: theme.radius.lg, padding: 20,
        display: 'flex', flexDirection: 'column', gap: 14,
        boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontFamily: theme.font.sans, fontSize: 16, fontWeight: 700, color: theme.color.text }}>Add a beer to tap</h3>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: theme.color.textDim, fontSize: 20, cursor: 'pointer', lineHeight: 1 }}>×</button>
        </div>
        <p style={{ margin: 0, fontFamily: theme.font.sans, fontSize: 12, color: theme.color.textDim }}>
          For a beer that isn’t a tracked keg — guest keg, commercial, donation, untracked homebrew.
        </p>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontFamily: theme.font.mono, fontSize: 10, letterSpacing: 1, color: theme.color.textDim, textTransform: 'uppercase' }}>Tap</span>
          <select value={tap} onChange={(e) => setTap(Number(e.target.value))} style={{
            fontFamily: theme.font.sans, fontSize: 14, color: theme.color.text,
            background: theme.color.inset, border: `1px solid ${theme.color.panelBorder}`,
            borderRadius: theme.radius.sm, padding: '7px 10px',
          }}>
            {tapOptions.map((n) => <option key={n} value={n}>Tap {n}</option>)}
          </select>
        </label>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {field('Beer name *', name, setName, { placeholder: 'e.g. Founders All Day IPA', wide: true })}
          {field('Style', style, setStyle, { placeholder: 'Session IPA' })}
          {field('ABV %', abv, setAbv, { placeholder: '4.7' })}
          {field('IBU', ibu, setIbu, { placeholder: '42' })}
          {field('SRM', srm, setSrm, { placeholder: '6' })}
          {field('FG', fg, setFg, { placeholder: '1.010' })}
        </div>

        {err && <p style={{ margin: 0, fontFamily: theme.font.sans, fontSize: 12, color: theme.color.red }}>{err}</p>}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button onClick={onClose} disabled={busy} style={{
            fontFamily: theme.font.sans, fontSize: 13, color: theme.color.textDim,
            background: 'transparent', border: `1px solid ${theme.color.panelBorder}`,
            borderRadius: theme.radius.sm, padding: '8px 14px', cursor: 'pointer',
          }}>Cancel</button>
          <button onClick={save} disabled={busy} style={{
            fontFamily: theme.font.sans, fontSize: 13, fontWeight: 600, color: theme.color.bgBase ?? '#06090d',
            background: theme.color.cyan, border: 'none',
            borderRadius: theme.radius.sm, padding: '8px 16px', cursor: 'pointer', opacity: busy ? 0.6 : 1,
          }}>{busy ? 'Saving…' : 'Put on tap'}</button>
        </div>
      </div>
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%',
      fontFamily: theme.font.mono, fontSize: 12, color: theme.color.textDim,
    }}>{children}</div>
  );
}
