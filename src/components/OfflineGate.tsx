import { HardDrive, WifiOff } from 'lucide-react';

interface OfflineGateProps {
  contextMessage?: string;
  onOpenVault: () => void;
}

export function OfflineGate({
  contextMessage,
  onOpenVault,
}: OfflineGateProps) {
  return (
    <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-10 max-w-xl mx-auto text-center my-8">
      <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 mb-4">
        <WifiOff className="w-5 h-5" />
      </div>
      <h2 className="font-display text-2xl font-semibold text-zinc-900 dark:text-zinc-50 mb-2 text-balance">
        Online Connection Required
      </h2>
      <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed mb-6">
        {contextMessage ||
          'Cloud notes, live editing, and online sharing require an active internet connection. Only notes you explicitly pre-downloaded are available while offline.'}
      </p>
      <button
        type="button"
        onClick={onOpenVault}
        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
      >
        <HardDrive className="w-4 h-4" />
        <span>
          Open Offline Vault
        </span>
      </button>
    </div>
  );
}
