import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Layers,
  Paperclip,
  Pin,
  Plus,
  Search,
  Sparkles,
  Star,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { DriveStore, FileRef } from 'drive-kv';
import {
  buildSeedLibraryOps,
  buildSeedNoteOps,
  LibraryItems,
  ResearchNotes,
  type LibraryItem,
  type ResearchNote,
} from '../schema';
import { useAuthState, useCollection } from '../store';

interface VaultViewProps {
  store: DriveStore;
  hasGoogleCredentials: boolean;
  onOpenSyncDrawer: () => void;
}

const STATUS_CYCLE: readonly LibraryItem['status'][] = ['inbox', 'reading', 'finished'];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function VaultView({ store, hasGoogleCredentials, onOpenSyncDrawer }: VaultViewProps) {
  const items = useCollection(store, LibraryItems);
  const notes = useCollection(store, ResearchNotes);
  const auth = useAuthState(store);

  const libraryHandle = store.collection(LibraryItems);
  const notesHandle = store.collection(ResearchNotes);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LibraryItem['status']>('all');
  const [kindFilter, setKindFilter] = useState<'all' | LibraryItem['kind']>('all');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  // Modals
  const [showItemModal, setShowItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<LibraryItem | null>(null);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [previewFile, setPreviewFile] = useState<{
    title: string;
    url: string;
    mimeType: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Item Form State
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [kind, setKind] = useState<LibraryItem['kind']>('paper');
  const [status, setStatus] = useState<LibraryItem['status']>('reading');
  const [totalPages, setTotalPages] = useState(120);
  const [tagsInput, setTagsInput] = useState('');
  const [summary, setSummary] = useState('');
  const [attachment, setAttachment] = useState<FileRef | undefined>(undefined);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Note Form State
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteItemId, setNoteItemId] = useState('');
  const [noteAccent, setNoteAccent] = useState<ResearchNote['accent']>('emerald');
  const [noteTags, setNoteTags] = useState('');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3400);
  };

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...items]
      .filter((item) => {
        if (statusFilter !== 'all' && item.status !== statusFilter) return false;
        if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.author.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [items, query, statusFilter, kindFilter]);

  const sortedNotes = useMemo(() => {
    return [...notes]
      .filter((n) => !selectedItemId || n.itemId === selectedItemId)
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [notes, selectedItemId]);

  const stats = useMemo(() => {
    const finished = items.filter((i) => i.status === 'finished').length;
    const attachments = items.filter((i) => Boolean(i.attachment)).length;
    return {
      totalItems: items.length,
      finished,
      totalNotes: notes.length,
      attachments,
    };
  }, [items, notes]);

  const openCreateItem = () => {
    setEditingItem(null);
    setTitle('');
    setAuthor('');
    setKind('paper');
    setStatus('inbox');
    setTotalPages(100);
    setTagsInput('');
    setSummary('');
    setAttachment(undefined);
    setUploadPct(null);
    setFormError(null);
    setShowItemModal(true);
  };

  const openEditItem = (item: LibraryItem) => {
    setEditingItem(item);
    setTitle(item.title);
    setAuthor(item.author);
    setKind(item.kind);
    setStatus(item.status);
    setTotalPages(item.progress.totalPages);
    setTagsInput(item.tags.join(', '));
    setSummary(item.summary);
    setAttachment(item.attachment);
    setUploadPct(null);
    setFormError(null);
    setShowItemModal(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!title.trim() || !author.trim()) {
      setFormError('Title and Author are required.');
      return;
    }

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    try {
      if (editingItem) {
        await libraryHandle.patch(editingItem.id, {
          title: title.trim(),
          author: author.trim(),
          kind,
          status,
          tags,
          summary: summary.trim(),
          progress: {
            currentPage: Math.min(editingItem.progress.currentPage, Math.max(1, totalPages)),
            totalPages: Math.max(1, totalPages),
          },
          attachment,
        });
        notify(`Patched "${title.trim()}" via collection.patch()`);
      } else {
        const id = `${kind}-${crypto.randomUUID().slice(0, 8)}`;
        await libraryHandle.put(id, {
          title: title.trim(),
          author: author.trim(),
          kind,
          status,
          rating: 0,
          tags,
          summary: summary.trim(),
          progress: {
            currentPage: status === 'finished' ? Math.max(1, totalPages) : 0,
            totalPages: Math.max(1, totalPages),
          },
          attachment,
          createdAt: new Date().toISOString(),
        });
        notify(`Saved "${title.trim()}" via collection.put() -> OPFS`);
      }
      setShowItemModal(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadOwnedBlob = async (file: File) => {
    setFormError(null);
    if (auth.status !== 'ready') {
      setFormError(
        'Sign in to Google Drive first (via the "Drive Sync" drawer) to upload owned blobs to appDataFolder.',
      );
      return;
    }
    try {
      setUploadPct(0);
      const ref = await store.attachOwnedBlob('library', file, (pct) => setUploadPct(pct));
      setAttachment(ref);
      setUploadPct(null);
      notify(`Uploaded owned blob "${ref.name}" to Drive appDataFolder + OPFS LRU cache`);
    } catch (err) {
      setUploadPct(null);
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickExternalFile = async () => {
    setFormError(null);
    try {
      const ref = await store.pickExternalFile({
        mimeTypes: ['application/pdf', 'image/png', 'image/jpeg', 'text/plain'],
        title: 'Link a PDF or Document from Google Drive',
      });
      if (ref) {
        setAttachment(ref);
        notify(`Linked external Drive file "${ref.name}" via drive.file Picker`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePreviewAttachment = async (item: LibraryItem) => {
    if (!item.attachment) return;
    try {
      if (item.attachment.source === 'external') {
        await store.openFileInNewTab(item.attachment);
        return;
      }
      const url = await store.getBlobUrl(item.attachment);
      setPreviewFile({
        title: item.attachment.name,
        url,
        mimeType: item.attachment.mimeType,
      });
    } catch (err) {
      notify(`Attachment preview failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSeedDemoData = async () => {
    await Promise.all([
      libraryHandle.batch(buildSeedLibraryOps()),
      notesHandle.batch(buildSeedNoteOps()),
    ]);
    notify('Seeded 5 library items & 3 research notes atomically via collection.batch()');
  };

  const handleBatchFinishReading = async () => {
    const reading = items.filter((i) => i.status === 'reading');
    if (reading.length === 0) {
      notify('No items currently in "reading" status.');
      return;
    }
    await libraryHandle.batch(
      reading.map((item) => ({
        type: 'patch' as const,
        id: item.id,
        partial: {
          status: 'finished' as const,
          progress: { ...item.progress, currentPage: item.progress.totalPages },
        },
      })),
    );
    notify(`Batch-patched ${reading.length} reading item(s) to "finished"`);
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    const id = `note-${crypto.randomUUID().slice(0, 8)}`;
    await notesHandle.put(id, {
      itemId: noteItemId || undefined,
      title: noteTitle.trim(),
      body: noteBody.trim(),
      accent: noteAccent,
      pinned: false,
      tags: noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      updatedAt: new Date().toISOString(),
    });
    setNoteTitle('');
    setNoteBody('');
    setNoteItemId('');
    setNoteTags('');
    setShowNoteModal(false);
    notify('Saved research note to OPFS');
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Offline-First Research Vault</h1>
          <p className="section-desc">
            Every mutation writes atomically to OPFS (<span className="mono">head.json.gz</span>)
            with Web Locks &amp; HLC timestamps, and syncs to Google Drive{' '}
            <span className="mono">appDataFolder</span>.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={handleSeedDemoData}>
            <Sparkles size={14} />
            Seed via batch()
          </button>
          <button type="button" className="btn" onClick={handleBatchFinishReading}>
            <Layers size={14} />
            Batch Finish Reading
          </button>
          <button type="button" className="btn btn-primary" onClick={openCreateItem}>
            <Plus size={15} />
            Add Item
          </button>
        </div>
      </div>

      {toast && (
        <div className="banner-ok" style={{ marginBottom: 16 }}>
          <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{toast}</div>
        </div>
      )}

      {!hasGoogleCredentials && (
        <div className="banner-info" style={{ marginBottom: 18 }}>
          <FolderOpen size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1 }}>
            <strong>Local-first mode active:</strong> Everything works offline right now using OPFS,
            gzipped snapshots, and HLC tombstones—try reloading the page! Want live cloud sync &amp;
            Google Picker?{' '}
            <button
              type="button"
              onClick={onOpenSyncDrawer}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                color: 'inherit',
                textDecoration: 'underline',
                fontWeight: 600,
              }}
            >
              Add your Google OAuth Client ID
            </button>
            .
          </div>
        </div>
      )}

      <div className="stats-grid">
        <div className="card stat-card">
          <div className="stat-label">Library Collection</div>
          <div className="stat-value">{stats.totalItems}</div>
          <div className="stat-sub">{stats.finished} finished</div>
        </div>
        <div className="card stat-card">
          <div className="stat-label">Notes Collection</div>
          <div className="stat-value">{stats.totalNotes}</div>
          <div className="stat-sub">Linked across collections</div>
        </div>
        <div className="card stat-card">
          <div className="stat-label">FileRef Attachments</div>
          <div className="stat-value">{stats.attachments}</div>
          <div className="stat-sub">appData blobs + Picker links</div>
        </div>
        <div className="card stat-card">
          <div className="stat-label">React Binding</div>
          <div className="stat-value mono" style={{ fontSize: 16, marginTop: 9 }}>
            useSyncExternalStore
          </div>
          <div className="stat-sub">Referentially stable getAll()</div>
        </div>
      </div>

      <div className="vault-grid">
        {/* Left: Library Items */}
        <section>
          <div className="toolbar">
            <div className="search-box">
              <Search size={15} />
              <input
                className="input"
                placeholder="Search titles, authors, tags…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <select
              className="select"
              style={{ width: 'auto' }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | LibraryItem['status'])}
            >
              <option value="all">All Statuses</option>
              <option value="inbox">Inbox</option>
              <option value="reading">Reading</option>
              <option value="finished">Finished</option>
            </select>

            <select
              className="select"
              style={{ width: 'auto' }}
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as 'all' | LibraryItem['kind'])}
            >
              <option value="all">All Kinds</option>
              <option value="book">Books</option>
              <option value="paper">Papers</option>
              <option value="article">Articles</option>
              <option value="manual">Manuals</option>
            </select>
          </div>

          {filteredItems.length === 0 ? (
            <div className="empty-state">
              <FileText size={32} style={{ color: 'var(--ink-faint)', marginBottom: 8 }} />
              <h3 style={{ margin: '0 0 6px' }}>Your vault is empty</h3>
              <p style={{ margin: '0 0 16px', color: 'var(--ink-muted)' }}>
                Seed a curated distributed-systems library with a single atomic{' '}
                <span className="mono">batch()</span> call, or add your own item.
              </p>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                <button type="button" className="btn btn-primary" onClick={handleSeedDemoData}>
                  <Sparkles size={14} />
                  Seed Sample Library
                </button>
                <button type="button" className="btn" onClick={openCreateItem}>
                  <Plus size={14} />
                  Add Custom Item
                </button>
              </div>
            </div>
          ) : (
            <div className="library-list">
              {filteredItems.map((item) => {
                const pct = Math.min(
                  100,
                  Math.round(
                    (item.progress.currentPage / Math.max(1, item.progress.totalPages)) * 100,
                  ),
                );
                const isSelected = selectedItemId === item.id;
                const linkedNotesCount = notes.filter((n) => n.itemId === item.id).length;

                return (
                  <article
                    key={item.id}
                    className="card item-card"
                    style={
                      isSelected
                        ? { borderColor: 'var(--accent)', boxShadow: 'var(--shadow-md)' }
                        : undefined
                    }
                  >
                    <div className="item-header">
                      <div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 7,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span className="pill mono" style={{ padding: '1px 7px', fontSize: 11 }}>
                            {item.kind}
                          </span>
                          <button
                            type="button"
                            className={`pill ${
                              item.status === 'finished'
                                ? 'pill-emerald'
                                : item.status === 'reading'
                                  ? 'pill-indigo'
                                  : 'pill-amber'
                            }`}
                            style={{ cursor: 'pointer', padding: '1px 8px', fontSize: 11 }}
                            title="Click to cycle status via collection.patch()"
                            onClick={() => {
                              const next =
                                STATUS_CYCLE[
                                  (STATUS_CYCLE.indexOf(item.status) + 1) % STATUS_CYCLE.length
                                ]!;
                              void libraryHandle.patch(item.id, { status: next });
                            }}
                          >
                            {item.status}
                          </button>
                          <span
                            className="mono"
                            style={{ fontSize: 11, color: 'var(--ink-faint)' }}
                          >
                            #{item.id}
                          </span>
                        </div>
                        <h3 className="item-title" style={{ marginTop: 6 }}>
                          {item.title}
                        </h3>
                        <div className="item-author">{item.author}</div>
                      </div>

                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-ghost'}`}
                          title="Filter notes linked to this item"
                          onClick={() => setSelectedItemId(isSelected ? null : item.id)}
                        >
                          <StickyNote size={13} />
                          {linkedNotesCount}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => openEditItem(item)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ color: 'var(--rose)' }}
                          title="Delete record (writes an HLC tombstone)"
                          onClick={async () => {
                            await libraryHandle.delete(item.id);
                            if (selectedItemId === item.id) setSelectedItemId(null);
                            notify(
                              `Deleted "${item.title}" — tombstone written to OPFS (check Inspector!)`,
                            );
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {item.summary && <p className="item-summary">{item.summary}</p>}

                    {item.tags.length > 0 && (
                      <div className="tag-row">
                        {item.tags.map((t) => (
                          <span key={t} className="tag">
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}

                    {item.attachment && (
                      <div className="attachment-chip">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <Paperclip size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 500,
                                fontSize: 13,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {item.attachment.name}
                            </div>
                            <div
                              className="mono"
                              style={{ fontSize: 11, color: 'var(--ink-faint)' }}
                            >
                              {item.attachment.source === 'appdata'
                                ? `appDataFolder · ${formatBytes(item.attachment.sizeBytes)}${
                                    item.attachment.sha256
                                      ? ` · sha256:${item.attachment.sha256.slice(0, 8)}…`
                                      : ''
                                  }`
                                : `external (drive.file) · ${item.attachment.mimeType}`}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: 6 }}>
                          {item.attachment.source === 'appdata' && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void handlePreviewAttachment(item)}
                            >
                              <Eye size={13} />
                              Preview
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void store.openFileInNewTab(item.attachment!)}
                          >
                            <ExternalLink size={13} />
                            Open
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="progress-row">
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        p.{item.progress.currentPage}/{item.progress.totalPages} ({pct}%)
                      </span>
                      <input
                        type="range"
                        className="progress-slider"
                        min={0}
                        max={item.progress.totalPages}
                        value={item.progress.currentPage}
                        onChange={(e) => {
                          const page = Number(e.target.value);
                          void libraryHandle.patch(item.id, {
                            progress: { ...item.progress, currentPage: page },
                            status:
                              page >= item.progress.totalPages
                                ? 'finished'
                                : page > 0
                                  ? 'reading'
                                  : item.status,
                          });
                        }}
                      />

                      <div className="stars" aria-label="Rating">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            className={`star-btn ${star <= item.rating ? 'filled' : ''}`}
                            title={`Rate ${star}/5 via patch()`}
                            onClick={() =>
                              void libraryHandle.patch(item.id, {
                                rating: item.rating === star ? 0 : star,
                              })
                            }
                          >
                            <Star size={14} fill={star <= item.rating ? 'currentColor' : 'none'} />
                          </button>
                        ))}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Research Notes Collection */}
        <aside className="notes-column">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Research Notes</h2>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)' }}>
                {selectedItemId ? (
                  <>
                    Filtered by <span className="mono">#{selectedItemId}</span>{' '}
                    <button
                      type="button"
                      onClick={() => setSelectedItemId(null)}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        color: 'var(--accent)',
                        textDecoration: 'underline',
                        fontSize: 12,
                      }}
                    >
                      clear
                    </button>
                  </>
                ) : (
                  'Separate "notes" collection (14d tombstone retention)'
                )}
              </div>
            </div>

            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                setNoteItemId(selectedItemId ?? '');
                setShowNoteModal(true);
              }}
            >
              <Plus size={13} />
              Note
            </button>
          </div>

          {sortedNotes.length === 0 ? (
            <div className="empty-state" style={{ padding: '28px 16px' }}>
              <StickyNote size={24} style={{ color: 'var(--ink-faint)', marginBottom: 6 }} />
              <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>No research notes yet.</div>
            </div>
          ) : (
            sortedNotes.map((note) => {
              const linked = note.itemId ? libraryHandle.get(note.itemId) : undefined;
              return (
                <div key={note.id} className={`card note-card accent-${note.accent}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{note.title}</h4>
                    <div style={{ display: 'flex', gap: 2 }}>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ color: note.pinned ? 'var(--accent)' : 'var(--ink-faint)' }}
                        title={note.pinned ? 'Unpin note' : 'Pin note'}
                        onClick={() =>
                          void notesHandle.patch(note.id, {
                            pinned: !note.pinned,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      >
                        <Pin size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ color: 'var(--rose)' }}
                        title="Delete note"
                        onClick={() => void notesHandle.delete(note.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {linked && (
                    <div
                      className="mono"
                      style={{ fontSize: 11, color: 'var(--accent)', marginTop: 4 }}
                    >
                      ↳ {linked.title}
                    </div>
                  )}

                  {note.body && (
                    <p style={{ margin: '8px 0 8px', fontSize: 13, color: 'var(--ink-muted)' }}>
                      {note.body}
                    </p>
                  )}

                  {note.tags.length > 0 && (
                    <div className="tag-row">
                      {note.tags.map((t) => (
                        <span key={t} className="tag">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </aside>
      </div>

      {/* Add / Edit Library Item Modal */}
      {showItemModal && (
        <div className="overlay" onClick={() => setShowItemModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
              }}
            >
              <h2 style={{ margin: 0, fontSize: 18 }}>
                {editingItem ? 'Edit Library Item' : 'Add Library Item'}
              </h2>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setShowItemModal(false)}
              >
                <X size={16} />
              </button>
            </div>

            {formError && (
              <div className="banner-warn" style={{ marginBottom: 12 }}>
                {formError}
              </div>
            )}

            <form className="form-grid" onSubmit={handleSaveItem}>
              <div className="field">
                <label>Title</label>
                <input
                  className="input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Paxos Made Simple"
                  required
                />
              </div>

              <div className="form-row-2">
                <div className="field">
                  <label>Author</label>
                  <input
                    className="input"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="e.g. Leslie Lamport"
                    required
                  />
                </div>
                <div className="field">
                  <label>Kind</label>
                  <select
                    className="select"
                    value={kind}
                    onChange={(e) => setKind(e.target.value as LibraryItem['kind'])}
                  >
                    <option value="paper">Paper</option>
                    <option value="book">Book</option>
                    <option value="article">Article</option>
                    <option value="manual">Manual</option>
                  </select>
                </div>
              </div>

              <div className="form-row-2">
                <div className="field">
                  <label>Status</label>
                  <select
                    className="select"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as LibraryItem['status'])}
                  >
                    <option value="inbox">Inbox</option>
                    <option value="reading">Reading</option>
                    <option value="finished">Finished</option>
                  </select>
                </div>
                <div className="field">
                  <label>Total Pages</label>
                  <input
                    type="number"
                    min={1}
                    className="input"
                    value={totalPages}
                    onChange={(e) => setTotalPages(Number(e.target.value) || 1)}
                  />
                </div>
              </div>

              <div className="field">
                <label>Tags (comma-separated)</label>
                <input
                  className="input"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="distributed-systems, crdt, pwa"
                />
              </div>

              <div className="field">
                <label>Summary</label>
                <textarea
                  className="textarea"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Key takeaways or abstract…"
                />
              </div>

              {/* Dual Attachment Workflow */}
              <div className="card card-padded" style={{ background: 'var(--bg)' }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
                  Large Attachment (<span className="mono">FileRefSchema</span>)
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 10 }}>
                  Attach an owned binary to Drive <span className="mono">appDataFolder</span>{' '}
                  (resumable upload + OPFS LRU cache) or link an existing user file via Google
                  Picker (<span className="mono">drive.file</span>).
                </div>

                {attachment ? (
                  <div className="attachment-chip" style={{ marginTop: 0 }}>
                    <div>
                      <div style={{ fontWeight: 500 }}>{attachment.name}</div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                        source: {attachment.source} · {attachment.mimeType}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => setAttachment(undefined)}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                      <Upload size={13} />
                      Upload Owned Blob
                      <input
                        type="file"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadOwnedBlob(file);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handlePickExternalFile()}
                    >
                      <FolderOpen size={13} />
                      Pick from Google Drive
                    </button>
                  </div>
                )}

                {uploadPct !== null && (
                  <div style={{ marginTop: 10 }}>
                    <div className="mono" style={{ fontSize: 11, marginBottom: 4 }}>
                      Resumable upload: {uploadPct}%
                    </div>
                    <div
                      style={{
                        height: 6,
                        borderRadius: 99,
                        background: 'var(--border)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${uploadPct}%`,
                          height: '100%',
                          background: 'var(--accent)',
                          transition: 'width 0.15s ease',
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setShowItemModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  {editingItem ? 'Save Patch' : 'Put Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Note Modal */}
      {showNoteModal && (
        <div className="overlay" onClick={() => setShowNoteModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
              }}
            >
              <h2 style={{ margin: 0, fontSize: 18 }}>New Research Note</h2>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setShowNoteModal(false)}
              >
                <X size={16} />
              </button>
            </div>

            <form className="form-grid" onSubmit={handleSaveNote}>
              <div className="field">
                <label>Title</label>
                <input
                  className="input"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Observation or highlight…"
                  required
                />
              </div>

              <div className="form-row-2">
                <div className="field">
                  <label>Link to Library Item (optional)</label>
                  <select
                    className="select"
                    value={noteItemId}
                    onChange={(e) => setNoteItemId(e.target.value)}
                  >
                    <option value="">None (Standalone Note)</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label>Accent</label>
                  <select
                    className="select"
                    value={noteAccent}
                    onChange={(e) => setNoteAccent(e.target.value as ResearchNote['accent'])}
                  >
                    <option value="emerald">Emerald</option>
                    <option value="amber">Amber</option>
                    <option value="sky">Sky</option>
                    <option value="rose">Rose</option>
                    <option value="slate">Slate</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label>Body</label>
                <textarea
                  className="textarea"
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Write your notes…"
                />
              </div>

              <div className="field">
                <label>Tags (comma-separated)</label>
                <input
                  className="input"
                  value={noteTags}
                  onChange={(e) => setNoteTags(e.target.value)}
                  placeholder="quote, insight"
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowNoteModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Note
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inline Blob Preview Modal */}
      {previewFile && (
        <div className="overlay" onClick={() => setPreviewFile(null)}>
          <div className="modal" style={{ maxWidth: 820 }} onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <h3 style={{ margin: 0 }}>{previewFile.title}</h3>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setPreviewFile(null)}
              >
                <X size={16} />
              </button>
            </div>
            {previewFile.mimeType.startsWith('image/') ? (
              <img
                src={previewFile.url}
                alt={previewFile.title}
                style={{ maxWidth: '100%', borderRadius: 8 }}
              />
            ) : (
              <iframe
                src={previewFile.url}
                title={previewFile.title}
                style={{
                  width: '100%',
                  height: '65vh',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
