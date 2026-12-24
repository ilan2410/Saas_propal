import { Zap } from 'lucide-react';

/** Remplace un écran de réglages qui ne sert qu'au questionnaire SP. */
export function ModeDirectNotice() {
  return (
    <div className="flex items-start gap-3 p-4 rounded-lg bg-blue-50 border border-blue-200">
      <Zap className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
      <p className="text-sm text-blue-800">
        Indisponible : ce template est en Mode direct, le questionnaire SP est désactivé. Vos réglages sont conservés.
      </p>
    </div>
  );
}
