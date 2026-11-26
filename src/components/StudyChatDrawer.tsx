import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Copy,
  Eraser,
  MessageSquareText,
  RotateCcw,
  Send,
  WifiOff,
  X,
} from 'lucide-react';
import type { Note } from '../types';

export type ChatRolePreset = 'tutor' | 'summarizer' | 'quizzer';
export type ChatModelMode = 'balanced' | 'fast';

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  modelUsed?: string;
}

interface StudyChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  isOnline: boolean;
  activeNote: Note | null;
}

const ROLE_OPTIONS: { id: ChatRolePreset; label: string; hint: string }[] = [
  { id: 'tutor', label: 'Study Tutor', hint: 'Step-by-step explanations' },
  { id: 'summarizer', label: 'Summarizer', hint: 'Key takeaways & outlines' },
  { id: 'quizzer', label: 'Quiz Coach', hint: 'Active recall practice' },
];

const STARTER_PROMPTS: Record<ChatRolePreset, string[]> = {
  tutor: [
    'Explain the core concepts in plain language.',
    'What common misconceptions should I watch out for?',
  ],
  summarizer: [
    'Summarize the key takeaways in bullet points.',
    'Extract key terms and concise definitions.',
  ],
  quizzer: [
    'Give me 3 active-recall questions to test my understanding.',
    'Create 4 quick study flashcards from this topic.',
  ],
};

export function StudyChatDrawer({
  isOpen,
  onClose,
  isOnline,
  activeNote,
}: StudyChatDrawerProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [rolePreset, setRolePreset] = useState<ChatRolePreset>('tutor');
  const [modelMode, setModelMode] = useState<ChatModelMode>('balanced');
  const [includeNoteContext, setIncludeNoteContext] = useState(true);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedPrompt, setFailedPrompt] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  async function sendPrompt(promptText: string, isRetry = false) {
    const trimmed = promptText.trim();
    if (!trimmed || sending || !isOnline) return;

    // Ensure history ends on a model turn before appending this new user prompt
    const cleanBase = [...messages];
    while (cleanBase.length > 0 && cleanBase[cleanBase.length - 1].role === 'user') {
      cleanBase.pop();
    }

    const userMessage: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed,
    };

    const nextHistory = [...cleanBase, userMessage];
    setMessages(nextHistory);
    if (!isRetry) setInput('');
    setSending(true);
    setErrorMsg(null);
    setFailedPrompt(null);

    const controller = new AbortController();
    activeAbortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 65000);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
          rolePreset,
          modelMode,
          noteContext:
            activeNote && includeNoteContext
              ? { title: activeNote.title, content: activeNote.content }
              : null,
        }),
      });

      const rawText = await response.text();
      let data: { reply?: string; model?: string; error?: string } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = { error: 'Unexpected server response. Please try again.' };
      }

      if (!response.ok || !data.reply) {
        throw new Error(data.error || 'Could not reach StudyTutor Ai.');
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `m_${Date.now()}`,
          role: 'model',
          text: data.reply || '',
          modelUsed: data.model,
        },
      ]);
    } catch (err) {
      const isTimeout = err instanceof DOMException && err.name === 'AbortError';
      setFailedPrompt(trimmed);
      setErrorMsg(
        isTimeout
          ? 'Gemini took too long to respond. Click Retry to try again.'
          : err instanceof Error
          ? err.message
          : 'Failed to get response from Gemini.'
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      setSending(false);
    }
  }

  async function handleCopy(msg: ChatMessage) {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }

  return (
    <div
      className={`fixed inset-0 z-50 transition-opacity duration-200 ${
        isOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
      }`}
      aria-hidden={!isOpen}
    >
      <div
        onClick={onClose}
        className="absolute inset-0 bg-zinc-900/30 dark:bg-black/60 backdrop-blur-[1px]"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="StudyTutor Ai"
        className={`fixed top-0 right-0 h-full w-full sm:w-[460px] bg-white dark:bg-zinc-900 border-l border-zinc-200 dark:border-zinc-800 flex flex-col transition-transform duration-200 ease-out ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="px-5 h-16 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <MessageSquareText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50 truncate">
              StudyTutor Ai
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setErrorMsg(null);
                  setFailedPrompt(null);
                }}
                title="Clear conversation"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Eraser className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close StudyTutor Ai"
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Role & Model Controls */}
        <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-[#FAF9F6] dark:bg-zinc-950 space-y-3 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-zinc-200/60 dark:bg-zinc-800 rounded-lg">
            {ROLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRolePreset(opt.id)}
                title={opt.hint}
                className={`flex-1 py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  rolePreset === opt.id
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="inline-flex items-center gap-2 text-zinc-600 dark:text-zinc-400">
              <span>Speed:</span>
              <select
                value={modelMode}
                onChange={(e) => setModelMode(e.target.value as ChatModelMode)}
                className="px-2 py-1 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-600"
              >
                <option value="balanced">Balanced (Gemini 4 Hydrogen)</option>
                <option value="fast">Fast (Gemini 3.1 Flash-Lite)</option>
              </select>
            </label>

            {activeNote && (
              <label className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300 cursor-pointer max-w-[200px]">
                <input
                  type="checkbox"
                  checked={includeNoteContext}
                  onChange={(e) => setIncludeNoteContext(e.target.checked)}
                  className="rounded border-zinc-300 dark:border-zinc-700 text-blue-600 focus:ring-blue-600"
                />
                <span className="truncate" title={activeNote.title}>
                  Use note context
                </span>
              </label>
            )}
          </div>
        </div>

        {/* Scrollable Conversation Thread */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {!isOnline ? (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl p-5 text-center my-6">
              <WifiOff className="w-5 h-5 text-amber-700 dark:text-amber-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 mb-1">
                Online Connection Required
              </p>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                StudyTutor Ai connects to Gemini online. Reconnect to ask questions or summarize your notes.
              </p>
            </div>
          ) : messages.length === 0 ? (
            <div className="py-6 space-y-5">
              <div>
                <h3 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50 mb-1">
                  Ask anything about your notes
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {activeNote && includeNoteContext
                    ? `Studying "${activeNote.title}". Choose a role above and ask a question or pick a quick prompt below.`
                    : 'Choose a study role above and start a multi-turn conversation with StudyTutor Ai to review topics, summarize concepts, or practice recall.'}
                </p>
              </div>

              <div className="space-y-2">
                {STARTER_PROMPTS[rolePreset].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendPrompt(prompt)}
                    className="w-full text-left px-3.5 py-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-[#FAF9F6] dark:bg-zinc-800/70 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:border-blue-400 dark:hover:border-blue-500 hover:text-zinc-900 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                  <span className="font-medium">
                    {msg.role === 'user' ? 'You' : 'StudyTutor Ai'}
                  </span>
                  {msg.modelUsed && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{msg.modelUsed}</span>
                    </>
                  )}
                </div>

                {msg.role === 'user' ? (
                  <div className="max-w-[85%] bg-blue-600 text-white px-4 py-2.5 rounded-xl text-sm leading-relaxed whitespace-pre-wrap">
                    {msg.text}
                  </div>
                ) : (
                  <div className="w-full bg-[#FAF9F6] dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl px-4 py-3 text-sm">
                    <div className="studynow-prose text-sm">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {msg.text}
                      </ReactMarkdown>
                    </div>
                    <div className="mt-2 pt-2 border-t border-zinc-200/70 dark:border-zinc-800 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
              Thinking...
            </div>
          )}

          {errorMsg && (
            <div className="px-3.5 py-2.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 rounded-lg text-xs text-red-800 dark:text-red-300 flex items-center justify-between gap-3">
              <span>{errorMsg}</span>
              {failedPrompt && !sending && (
                <button
                  type="button"
                  onClick={() => void sendPrompt(failedPrompt, true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 text-white font-medium hover:bg-red-700 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          <div ref={threadEndRef} />
        </div>

        {/* Input Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendPrompt(input);
          }}
          className="p-4 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shrink-0"
        >
          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={input}
              disabled={!isOnline || sending}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendPrompt(input);
                }
              }}
              placeholder={
                isOnline
                  ? 'Ask StudyTutor Ai a question...'
                  : 'Connect online to chat with StudyTutor Ai'
              }
              className="flex-1 min-w-0 resize-none px-3 py-2 text-sm bg-[#FAF9F6] dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-600 disabled:bg-zinc-100 dark:disabled:bg-zinc-800"
            />
            <button
              type="submit"
              disabled={!isOnline || sending || !input.trim()}
              aria-label="Send message"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-zinc-300 dark:disabled:bg-zinc-800 disabled:text-zinc-500 transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
