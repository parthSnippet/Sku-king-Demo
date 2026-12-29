import { MAX_ATTACHMENT_BYTES } from '../actions/orders';
import { useErp } from '../context/ErpContext';
import { readFile } from './ui';

export interface PickedFile {
  name: string;
  dataUrl: string;
  fileSize: number;
}

export function DocumentLink({ doc }: { doc: { name: string; dataUrl?: string } }) {
  if (!doc.dataUrl) return <span>{doc.name}</span>;
  return (
    <a href={doc.dataUrl} download={doc.name} className="text-blue-700 underline break-all">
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
        <span className="block text-[11px] font-semibold text-slate-600 mb-1">
          Attachments (up to {MAX_ATTACHMENT_BYTES / 1024} KB each, kept in this browser)
        </span>
        <input
          type="file"
          multiple
          className="text-xs"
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
          <button type="button" onClick={() => onRemove(i)} className="text-rose-700 cursor-pointer" aria-label={`Remove ${f.name}`}>
            Remove
          </button>
        </span>
      ))}
    </div>
  );
}
