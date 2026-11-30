'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

const STATUTS = [
  { value: 'brouillon', label: 'Brouillon', className: 'bg-gray-100 text-gray-700 border-gray-300' },
  { value: 'teste', label: 'Testé', className: 'bg-amber-50 text-amber-700 border-amber-300' },
  { value: 'actif', label: 'Actif', className: 'bg-green-50 text-green-700 border-green-300' },
];

export function TemplateStatusSelect({
  templateId,
  currentStatus,
}: {
  templateId: string;
  currentStatus: string | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(currentStatus || 'brouillon');
  const [loading, setLoading] = useState(false);

  const onChange = async (next: string) => {
    const previous = status;
    setStatus(next);
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/templates/${templateId}/update`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statut: next }),
      });
      if (!res.ok) throw new Error('Erreur mise à jour statut');
      router.refresh();
    } catch (error) {
      console.error(error);
      setStatus(previous);
      alert('Erreur lors de la mise à jour du statut');
    } finally {
      setLoading(false);
    }
  };

  const current = STATUTS.find((s) => s.value === status) ?? STATUTS[0];

  return (
    <div className="flex items-center gap-2">
      <select
        value={status}
        disabled={loading}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Statut du template"
        className={`text-xs font-medium rounded-full border px-2 py-1 disabled:opacity-50 ${current.className}`}
      >
        {STATUTS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      {loading && <Loader2 className="w-3 h-3 animate-spin text-gray-500" />}
    </div>
  );
}
