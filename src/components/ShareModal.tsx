import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Copy, Globe, Link2, Lock, MailPlus, Trash2, X } from 'lucide-react';
import {
  createInviteOnline,
  removeMemberOnline,
  revokeInviteOnline,
  subscribeNoteInvitesForNote,
  subscribeNoteMembers,
  updateMemberRoleOnline,
  updateNoteVisibilityOnline,
} from '../lib/notesService';
import type {
  CollaboratorRole,
  Note,
  NoteInvite,
  NoteMember,
  NoteVisibility,
} from '../types';

interface ShareModalProps {
  note: Note;
  user: User;
  onClose: () => void;
  onVisibilityUpdated: (visibility: NoteVisibility) => void;
}

const VISIBILITY_OPTIONS: {
  id: NoteVisibility;
  label: string;
  description: string;
  icon: typeof Lock;
}[] = [
  {
    id: 'private',
    label: 'Private',
    description: 'Only you and invited collaborators can read this note.',
    icon: Lock,
  },
  {
    id: 'unlisted',
    label: 'Unlisted Link',
    description: 'Anyone with the direct link can view online.',
    icon: Link2,
  },
  {
    id: 'public',
    label: 'Public',
    description: 'Visible in Explore Public and accessible via link.',
    icon: Globe,
  },
];

export function ShareModal({
  note,
  user,
  onClose,
  onVisibilityUpdated,
}: ShareModalProps) {
  const [visibility, setVisibility] = useState<NoteVisibility>(note.visibility);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [copied, setCopied] = useState(false);

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<CollaboratorRole>('viewer');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [invites, setInvites] = useState<NoteInvite[]>([]);
  const [members, setMembers] = useState<NoteMember[]>([]);

  const shareUrl = `${window.location.origin}/?note=${note.id}`;

  useEffect(() => {
    const unsubInvites = subscribeNoteInvitesForNote(
      note.id,
      user.uid,
      setInvites,
      (err) => setInviteError(err.message)
    );
    const unsubMembers = subscribeNoteMembers(
      note.id,
      user.uid,
      setMembers,
      (err) => setInviteError(err.message)
    );
    return () => {
      unsubInvites();
      unsubMembers();
    };
  }, [note.id, user.uid]);

  async function handleVisibilityChange(next: NoteVisibility) {
    if (next === visibility || savingVisibility) return;
    setSavingVisibility(true);
    setInviteError(null);
    try {
      await updateNoteVisibilityOnline(note.id, next);
      setVisibility(next);
      onVisibilityUpdated(next);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Failed to update visibility.');
    } finally {
      setSavingVisibility(false);
    }
  }

  async function handleCopyLink() {
    try {
      if (visibility === 'private') {
        await handleVisibilityChange('unlisted');
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setInviteError('Clipboard copy failed. Copy the URL shown below manually.');
    }
  }

  async function handleInviteSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = email.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@') || cleaned.length > 160) {
      setInviteError('Enter a valid collaborator email address.');
      return;
    }
    if (cleaned === (user.email || '').toLowerCase()) {
      setInviteError('You are already the owner of this note.');
      return;
    }
    if (invites.some((inv) => inv.recipientEmail === cleaned && inv.status !== 'revoked')) {
      setInviteError('An active share invite already exists for this email.');
      return;
    }

    setSendingInvite(true);
    setInviteError(null);
    setInviteFeedback(null);
    try {
      await createInviteOnline({
        note,
        recipientEmail: cleaned,
        role,
        user,
      });
      setEmail('');
      setInviteFeedback(`Invitation sent to ${cleaned}.`);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Could not send invitation.');
    } finally {
      setSendingInvite(false);
    }
  }

  async function handleRevokeInvite(inv: NoteInvite) {
    const matchedMember = members.find((m) => m.inviteId === inv.id);
    try {
      await revokeInviteOnline(inv.id, note.id, matchedMember?.uid);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Could not revoke invitation.');
    }
  }

  async function handleRoleChange(member: NoteMember, nextRole: CollaboratorRole) {
    try {
      await updateMemberRoleOnline(note.id, member.uid, nextRole);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Could not update role.');
    }
  }

  async function handleRemoveMember(member: NoteMember) {
    try {
      await removeMemberOnline(note.id, member.uid, member.inviteId);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Could not remove collaborator.');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-900/40 dark:bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl max-w-lg w-full p-6 shadow-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h2
              id="share-modal-title"
              className="font-display text-xl font-semibold text-zinc-900 dark:text-zinc-50"
            >
              Share Note Online
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 truncate max-w-sm">
              {note.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Visibility Selector */}
        <div className="mb-6">
          <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
            Online Visibility
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {VISIBILITY_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = visibility === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={savingVisibility}
                  onClick={() => handleVisibilityChange(opt.id)}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    selected
                      ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/40 text-zinc-900 dark:text-zinc-50'
                      : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-600'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                    <Icon
                      className={`w-3.5 h-3.5 ${
                        selected ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    />
                    <span>{opt.label}</span>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Direct Share Link */}
        <div className="mb-6 pb-6 border-b border-zinc-200 dark:border-zinc-800">
          <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
            Direct Online Link
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={shareUrl}
              aria-label="Share URL"
              className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-700 dark:text-zinc-300 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : visibility === 'private' ? 'Enable & Copy' : 'Copy Link'}</span>
            </button>
          </div>
          {visibility === 'private' && (
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1.5">
              This note is currently Private. Clicking &ldquo;Enable &amp; Copy&rdquo; switches it to Unlisted Link, or invite collaborators below.
            </p>
          )}
        </div>

        {/* Invite Collaborator by Email */}
        <form onSubmit={handleInviteSubmit} className="mb-5">
          <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
            Invite Collaborator by Email
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colleague@example.com"
              className="flex-1 min-w-0 px-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-600"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as CollaboratorRole)}
              aria-label="Collaborator role"
              className="px-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-600"
            >
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </select>
            <button
              type="submit"
              disabled={sendingInvite}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 rounded-lg hover:bg-zinc-800 dark:hover:bg-zinc-200 disabled:bg-zinc-300 dark:disabled:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MailPlus className="w-4 h-4" />
              <span>{sendingInvite ? 'Sending...' : 'Invite'}</span>
            </button>
          </div>

          {inviteFeedback && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-2">{inviteFeedback}</p>
          )}
          {inviteError && (
            <p className="text-xs text-red-700 dark:text-red-400 mt-2">{inviteError}</p>
          )}
        </form>

        {/* Active Collaborators & Pending Invites */}
        {(members.length > 0 || invites.length > 0) && (
          <div className="space-y-3">
            <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Collaborators &amp; Invitations
            </p>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
              {members.map((member) => (
                <div
                  key={member.uid}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {member.displayName}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Active collaborator</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={member.role}
                      onChange={(e) =>
                        handleRoleChange(member, e.target.value as CollaboratorRole)
                      }
                      aria-label={`Role for ${member.displayName}`}
                      className="px-2 py-1 text-xs border border-zinc-200 dark:border-zinc-700 rounded bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-200"
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Editor</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(member)}
                      aria-label={`Remove ${member.displayName}`}
                      className="p-1 text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}

              {invites
                .filter((inv) => inv.status === 'pending')
                .map((inv) => (
                  <div
                    key={inv.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                        {inv.recipientEmail}
                      </p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Pending · {inv.role === 'editor' ? 'Editor' : 'Viewer'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRevokeInvite(inv)}
                      className="text-xs font-medium text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Revoke
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
