import { theme, hexA } from '../theme/tokens';
import { useKegs, type Keg } from '../hooks/useKegs';
import { useAssignableBatches } from '../hooks/useBrewery';

/**
 * On Tap — the glanceable "what's pouring now" board, as a GlassHaus view
 * alongside Tanks/Kegs/Brew Day. Mirrors the standalone bar-top kiosk
 * (kegs service /taplist) but rendered natively in the app's design system so
 * it works over Tailscale (no cross-port iframe) and matches the theme.
 *
 * On Tap  = taps whose current_keg is set, joined to that keg for beer/style/ABV.
 * Coming Soon = Brewfather Fermenting/Conditioning batches (useAssignableBatches).
 *   FG/ETA aren't in that feed (the kiosk gets those from HA) so we show name +
 *   status rather than faking numbers — honest and still useful at a glance.
 */
export function TapListView() {
  const { kegs, taps, error, loading } = useKegs();
  const coming = useAssignableBatches();

  if (loading) return <Center>loading taps…</Center>;
  if (error) return <Center><span style={{ color: theme.color.red }}>Keg service unreachable: {error}</span></Center>;

  const kegById = new Map<string, Keg>(kegs.map((k) => [k.id, k]));
  // Tapped lines, in tap-number order — this is the pour list.
  const onTap = taps
    .filter((t) => t.current_keg)
    .map((t) => ({ tap: t.tap, label: t.label, keg: t.current_keg ? kegById.get(t.current_keg) : undefined }))
    .sort((a, b) => a.tap - b.tap);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, height: '100%', overflowY: 'auto', paddingBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <h2 style={{ margin: 0, fontFamily: theme.font.sans, fontSize: 16, fontWeight: 700, color: theme.color.text }}>🍺 On Tap</h2>
        <span style={{ fontFamily: theme.font.mono, fontSize: 11, color: theme.color.textDim }}>
          {onTap.length} pouring
        </span>
      </div>

      {onTap.length === 0 ? (
        <Center>Nothing on tap right now.</Center>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
          {onTap.map(({ tap, label, keg }) => (
            <TapCard key={tap} tap={tap} tapLabel={label} keg={keg} />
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

function TapCard({ tap, tapLabel, keg }: { tap: number; tapLabel: string; keg: Keg | undefined }) {
  const accent = theme.color.green;
  const beer = keg?.beer_batch || keg?.label || tapLabel || 'Unknown';
  const style = keg?.beer_style || null;

  // Same chip set the kiosk (taplistHtml) shows: ABV / IBU / SRM / FG.
  const abv = keg?.beer_abv != null ? `${keg.beer_abv.toFixed(1)}%` : null;
  const ibu = keg?.beer_ibu != null ? String(Math.round(keg.beer_ibu)) : null;
  const srm = keg?.beer_srm != null ? String(Math.round(keg.beer_srm)) : null;
  const fg = keg?.beer_fg != null ? keg.beer_fg.toFixed(3) : null;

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
        }}>TAP {tap}</span>
      </div>
      <div style={{ fontFamily: theme.font.sans, fontSize: 20, fontWeight: 700, color: theme.color.text, lineHeight: 1.15 }}>{beer}</div>
      {style && <div style={{ fontFamily: theme.font.sans, fontSize: 13, color: theme.color.textDim, marginTop: -2 }}>{style}</div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 'auto' }}>
        <Chip label="ABV" value={abv} />
        <Chip label="IBU" value={ibu} />
        <Chip label="SRM" value={srm} />
        <Chip label="FG" value={fg} />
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
