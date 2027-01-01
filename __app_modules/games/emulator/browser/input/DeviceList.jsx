// DeviceList — the Bluetooth screen's left column: one tall row per paired
// device below Search, then guides for unpaired devices. Picking a row shows that
// device's page beside the list.
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import React from 'react';

function PairedShape() {
  return <div className="bts-device" aria-hidden="true">
    <span className="bts-device-text">
      <span className="bts-device-name"><SkeletonText width="11ch" /></span>
      <span className="bts-device-detail"><SkeletonText width="7ch" /></span>
    </span>
  </div>;
}

export function DeviceList({ timing, failed, onRetry, rows, selected, onSelect, hints = [], onGuide, onSearch, checking = false }) {
  return (
    <nav className="bts-devices" aria-label="Paired devices">
      <button type="button" className="bts-device bts-device--search" data-autofocus={selected ? undefined : ''} onClick={onSearch}>
        <span className="bts-device-text"><span className="bts-device-name">Search for devices</span></span>
      </button>
      <DataSlot name="paired devices" placeholder={PairedShape} timing={timing}
        onRetry={onRetry} outcome={dataOutcome({ data: checking ? null : rows, error: failed })}
        empty={<p className="bts-empty">No Bluetooth devices paired yet.</p>}>
        <ul className="bts-device-list">
          {rows.map((r) => {
            const isSel = r.address === selected;
            return (
              <li key={r.address}>
                <button
                  type="button"
                  className={`bts-device${isSel ? ' is-selected' : ''}`}
                  data-address={r.address}
                  data-status={r.status}
                  aria-current={isSel ? 'true' : undefined}
                  data-autofocus={isSel ? '' : undefined}
                  onClick={() => onSelect(r)}
                >
                  <span className="bts-device-text">
                    <span className="bts-device-line">
                      <span className="bts-device-name">{r.name}</span>
                      <span className={`bts-device-status bts-status-${r.status}`}>
                        <span className="bts-dot" aria-hidden="true" />
                        {r.statusText}
                      </span>
                    </span>
                    <span className="bts-device-detail">{r.detail}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </DataSlot>
      {/* A guide is eligible only after we know which devices are already paired. */}
      {!checking && hints.length ? (
        <ul className="bts-device-list bts-hint-list" aria-label="How to pair">
          {hints.map((h) => (
            <li key={h.id}>
              <button type="button" className="bts-device bts-device--hint" onClick={() => onGuide(h)}>
                <span className="bts-device-text">
                  <span className="bts-device-name">How to pair {h.label}</span>
                  {h.mode ? <span className="bts-device-detail">{h.mode}</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </nav>
  );
}

export default DeviceList;
