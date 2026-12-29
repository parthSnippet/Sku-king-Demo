import { MAX_ATTACHMENT_BYTES } from '../actions/orders';
import { useErp } from '../context/ErpContext';
import { labelClass, readFile } from './ui';

export interface PickedFile {
  name: string;
  dataUrl: string;
  fileSize: number;
}

export function DocumentLink({ doc }: { doc: { name: string; dataUrl?: string } }) {
  if (!doc.dataUrl) return <span>{doc.name}</span>;
  return (
    <a href={doc.dataUrl} download={doc.name} className="text-blue-800 underline underline-offset-2 break-all">
      {doc.name}
    </a>
  );
}

export function AttachmentPicker({
  files,
  onAdd,
  onRemove,
}: {
  files: Array<{ name: string; dataUrl?: string }>;
  onAdd: (file: PickedFile) => void;
  onRemove: (index: number) => void;
}) {
  const { addToast } = useErp();
  return (
    <div className="text-xs space-y-1.5">
      <label className="block">
        <span className={labelClass}>Files (up to {MAX_ATTACHMENT_BYTES / 1024} KB each, saved in this browser)</span>
        <input
          type="file"
          multiple
          className="w-full text-xs file:mr-3 file:min-h-9 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-3 file:font-semibold file:text-slate-800"
          onChange={async (e) => {
            const picked = Array.from(e.target.files || []);
            e.target.value = '';
            for (const file of picked) {
              if (file.size > MAX_ATTACHMENT_BYTES) {
                addToast(`"${file.name}" is larger than ${MAX_ATTACHMENT_BYTES / 1024} KB.`, 'error');
                continue;
              }
              try {
                onAdd(await readFile(file));
              } catch {
                addToast(`"${file.name}" could not be read.`, 'error');
              }
            }
          }}
        />
      </label>
      {files.map((f, i) => (
        <span key={i} className="flex items-center gap-2">
          <DocumentLink doc={f} />
          <button type="button" onClick={() => onRemove(i)} className="px-2 py-1 font-semibold text-rose-700 underline underline-offset-2 cursor-pointer" aria-label={`Remove ${f.name}`}>
            Remove
          </button>
        </span>
      ))}
    </div>
  );
}
