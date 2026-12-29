import { useRef, useState } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY } from '../data/initialErpData';
import { downloadFile } from '../utils/costingEngine';
import { daysBetween, TODAY_ISO } from '../utils/today';
import { Btn, inputClass, labelClass, Modal } from './ui';

const LAST_BACKUP_KEY = 'sky_king_packing_last_backup_v1';
const REMIND_AFTER_DAYS = 7;

function lastBackup(): string | null {
  try {
    return localStorage.getItem(LAST_BACKUP_KEY);
  } catch {
    return null;
  }
}

function useBackup() {
  const { exportErpJson, addToast } = useErp();
  const [last, setLast] = useState(lastBackup);
  const takeBackup = () => {
    downloadFile(`sky-king-backup-${TODAY_ISO}.json`, exportErpJson(), 'application/json');
    addToast('Backup file downloaded. Keep a copy outside this device.', 'success');
    setLast(TODAY_ISO);
    try {
      localStorage.setItem(LAST_BACKUP_KEY, TODAY_ISO);
    } catch {
      // Only the reminder depends on this.
    }
  };
  return { last, takeBackup };
}

/** The data lives in one browser only, so a missing backup is worth a reminder. */
export function BackupReminder() {
  const { can } = useErp();
  const { last, takeBackup } = useBackup();
  const days = last ? daysBetween(last, TODAY_ISO) : null;
  if (!can('view_reports') || (days !== null && days < REMIND_AFTER_DAYS)) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <p>
        <strong>{days === null ? 'No backup was taken in this browser yet.' : `The last backup is ${days} days old.`}</strong> The data is saved in this browser only.
      </p>
      <Btn onClick={takeBackup}><Download className="w-4 h-4" /> Take a backup</Btn>
    </div>
  );
}

export function BackupDialog({ onClose }: { onClose: () => void }) {
  const { importErpJson, resetErpData, addToast, can } = useErp();
  const { last, takeBackup } = useBackup();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [word, setWord] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  return (
    <Modal title="Backup & data" onClose={onClose}>
      <section className="space-y-2">
        <h4 className="text-sm font-bold text-slate-900">Take a backup</h4>
        <p className="text-sm text-slate-600">
          All data is saved in this browser on this device only. Download it once a week and keep the file in a safe place, for example on a pen drive.
          {last && ` Last backup: ${formatDateDDMMMYYYY(last)}.`}
        </p>
        <Btn tone="primary" onClick={takeBackup}><Download className="w-4 h-4" /> Export JSON</Btn>
      </section>

      {can('reset_data') && (
        <section className="space-y-2 pt-4 border-t border-slate-200">
          <h4 className="text-sm font-bold text-slate-900">Bring back a backup, or move the data to another device</h4>
          <p className="text-sm text-slate-600">Choose a backup file. It replaces everything that is in the portal now.</p>
          <input
            ref={picker}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label="Backup file"
            onChange={async (e) => {
              const picked = e.target.files?.[0];
              e.target.value = '';
              if (!picked) return;
              try {
                setFile({ name: picked.name, text: await picked.text() });
              } catch {
                addToast(`"${picked.name}" could not be read.`, 'error');
              }
            }}
          />
          {file ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
              <p className="text-sm text-amber-950">Replace all data with <strong className="break-all">{file.name}</strong>?</p>
              <div className="flex flex-wrap gap-2">
                <Btn tone="primary" onClick={() => (importErpJson(file.text).ok ? onClose() : setFile(null))}>Replace the data</Btn>
                <Btn onClick={() => setFile(null)}>Cancel</Btn>
              </div>
            </div>
          ) : (
            <Btn onClick={() => picker.current?.click()}><Upload className="w-4 h-4" /> Import JSON</Btn>
          )}
        </section>
      )}

      {can('reset_data') && (
        <section className="space-y-2 pt-4 border-t border-slate-200">
          <h4 className="text-sm font-bold text-rose-800">Start again with the demo data</h4>
          <p className="text-sm text-slate-600">This removes all your orders, stock and entries from the portal. Take a backup first.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="w-44">
              <span className={labelClass}>Type RESET to allow it</span>
              <input className={inputClass} value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" />
            </label>
            <Btn tone="danger" disabled={word.trim().toUpperCase() !== 'RESET'} onClick={() => resetErpData().ok && onClose()}>
              <RotateCcw className="w-4 h-4" /> Reset Seed Data
            </Btn>
          </div>
        </section>
      )}
    </Modal>
  );
}
