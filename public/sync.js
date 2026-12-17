import { MODES } from "./editor.js";

const AUTOSAVE_DELAY_MS = 400;
const MAX_NOTE_NAME_LENGTH = 200;
const MAX_CONFLICT_COPY_ATTEMPTS = 100;

function pad(value, width = 2) {
  return String(value).padStart(width, "0");
}

function formatConflictStamp(date, attempt) {
  const at = new Date(date.getTime() + attempt * 1000);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(
    at.getHours(),
  )}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
}

export function conflictCopyName(name, date, attempt = 0) {
  const suffix = ` (conflict ${formatConflictStamp(date, attempt)})`;
  const maxBase = Math.max(0, MAX_NOTE_NAME_LENGTH - suffix.length);
  const base = name.slice(0, maxBase).trimEnd();
  return `${base}${suffix}`;
}

function restoreMode(editor, mode) {
  if (editor.mode === mode) return;
  if (mode === MODES.INSERT) editor.handleKey("i");
  else if (mode === MODES.SEARCH) editor.handleKey("/");
}

export function createNoteSync({
  editor,
  requestJson,
  setStatus = () => {},
  onReload = () => {},
  onNoteChanged = () => {},
  isBlocked = () => false,
  getScrollTop = () => 0,
  setScrollTop = () => {},
  now = () => new Date(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  autosaveDelay = AUTOSAVE_DELAY_MS,
}) {
  let currentName = null;
  let revision = null;
  let updatedAt = null;
  let lastSavedContent = "";
  let saving = false;
  let saveQueued = false;
  let saveTimer = null;
  let notice = "";

  function clearSaveTimer() {
    if (saveTimer !== null && saveTimer !== undefined) {
      clearTimer(saveTimer);
      saveTimer = null;
    }
  }

  function scheduleSave() {
    clearSaveTimer();
    saveTimer = setTimer(() => {
      saveTimer = null;
      saveNow();
    }, autosaveDelay);
  }

  function isDirty() {
    return Boolean(currentName) && editor.text !== lastSavedContent;
  }

  function setFailureStatus(error) {
    if (!notice) setStatus(`save failed: ${error?.message ?? "unknown error"}`);
  }

  function applySaved(name, saved, content) {
    if (currentName !== name) return;
    revision = saved?.revision ?? revision;
    if (saved?.updatedAt !== undefined) updatedAt = saved.updatedAt;
    lastSavedContent = saved?.content ?? content;
    if (editor.text === lastSavedContent) {
      if (!notice) setStatus("");
    } else {
      scheduleSave();
    }
  }

  async function createConflictCopy(originalName) {
    const date = now();
    let lastError = null;
    for (let attempt = 0; attempt < MAX_CONFLICT_COPY_ATTEMPTS; attempt++) {
      const copyName = conflictCopyName(originalName, date, attempt);
      const content = editor.text;
      try {
        const created = await requestJson("/api/notes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: copyName, content }),
        });
        const createdName = created?.name ?? copyName;
        currentName = createdName;
        revision = created?.revision ?? null;
        updatedAt = created?.updatedAt ?? null;
        lastSavedContent = created?.content ?? content;
        notice = `"${originalName}" changed elsewhere; your edits are in "${createdName}"`;
        setStatus(notice);
        if (editor.text !== lastSavedContent) scheduleSave();
        onNoteChanged();
        return created;
      } catch (error) {
        lastError = error;
        if (error?.status === 409) continue;
        throw error;
      }
    }
    throw lastError ?? new Error("Could not create conflict copy");
  }

  async function saveNow() {
    if (!currentName) return true;
    clearSaveTimer();

    if (editor.text === lastSavedContent) {
      if (!notice) setStatus("");
      return true;
    }
    if (saving) {
      saveQueued = true;
      return true;
    }

    const name = currentName;
    const content = editor.text;
    const revisionToSend = revision;
    saving = true;

    try {
      const saved = await requestJson(
        `/api/notes/${encodeURIComponent(name)}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ content, revision: revisionToSend }),
        },
      );
      applySaved(name, saved, content);
      return true;
    } catch (error) {
      if (currentName !== name) return true;
      if (error?.status === 409 || error?.status === 404) {
        try {
          await createConflictCopy(name);
          return true;
        } catch (copyError) {
          setFailureStatus(copyError);
          return false;
        }
      }
      setFailureStatus(error);
      return false;
    } finally {
      saving = false;
      if (saveQueued) {
        saveQueued = false;
        if (isDirty()) saveNow();
      }
    }
  }

  function noteChanged() {
    if (!currentName) return;
    if (editor.text === lastSavedContent) return;
    scheduleSave();
  }

  function adoptNote(note) {
    clearSaveTimer();
    currentName = note.name;
    revision = note.revision ?? null;
    updatedAt = note.updatedAt ?? null;
    lastSavedContent = editor.text;
    saveQueued = false;
    notice = "";
    setStatus("");
  }

  function noteRenamed(renamed) {
    currentName = renamed?.name ?? currentName;
    if (renamed?.updatedAt !== undefined) updatedAt = renamed.updatedAt;
    if (renamed?.revision !== undefined) revision = renamed.revision;
    notice = "";
    setStatus("");
    onNoteChanged();
  }

  function applyReload(note) {
    const mode = editor.mode;
    const line = editor.line;
    const col = editor.col;
    const scrollTop = getScrollTop();
    editor.setContent(note.content ?? "");
    restoreMode(editor, mode);
    editor.setCursor(line, col);
    lastSavedContent = editor.text;
    if (note.revision !== undefined) revision = note.revision;
    if (note.updatedAt !== undefined) updatedAt = note.updatedAt;
    onReload();
    setScrollTop(scrollTop);
  }

  async function refresh() {
    if (!currentName || isBlocked()) return false;
    if (saving || editor.text !== lastSavedContent) return false;
    const name = currentName;
    let listed = [];
    try {
      const data = await requestJson("/api/notes");
      listed = Array.isArray(data?.notes) ? data.notes : [];
    } catch {
      return false;
    }
    const entry = listed.find((note) => note?.name === name);
    if (!entry || entry.updatedAt === updatedAt) return false;
    if (
      currentName !== name ||
      saving ||
      editor.text !== lastSavedContent ||
      isBlocked()
    ) {
      return false;
    }
    let note;
    try {
      note = await requestJson(`/api/notes/${encodeURIComponent(name)}`);
    } catch {
      return false;
    }
    if (
      currentName !== name ||
      saving ||
      editor.text !== lastSavedContent ||
      isBlocked()
    ) {
      return false;
    }
    applyReload(note);
    return true;
  }

  return {
    get currentName() {
      return currentName;
    },
    get revision() {
      return revision;
    },
    get updatedAt() {
      return updatedAt;
    },
    get lastSavedContent() {
      return lastSavedContent;
    },
    get notice() {
      return notice;
    },
    isDirty,
    isSaving: () => saving,
    noteChanged,
    saveNow,
    adoptNote,
    noteRenamed,
    refresh,
  };
}
