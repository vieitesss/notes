import { MODES } from "./editor.js";

const AUTOSAVE_DELAY_MS = 400;
const MAX_NOTE_NAME_LENGTH = 200;
const MAX_CONFLICT_COPY_ATTEMPTS = 100;
const MAX_CONFLICT_COPY_ROUNDS = 3;

function pad(value, width = 2) {
  return String(value).padStart(width, "0");
}

function formatConflictStamp(date, attempt) {
  const at = new Date(date.getTime() + attempt * 1000);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(
    at.getHours(),
  )}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
}

function conflictCopyName(name, date, attempt = 0) {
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

function makeSession({ name, revision, updatedAt, lastSavedContent, latestText }) {
  return {
    name,
    revision: revision ?? null,
    updatedAt: updatedAt ?? null,
    lastSavedContent,
    latestText: latestText ?? lastSavedContent,
    abandoned: false,
    replacement: null,
  };
}

function replacementOf(session) {
  let current = session;
  while (current?.abandoned && current.replacement) {
    current = current.replacement;
  }
  return current;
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
  let currentSession = null;
  let saveJobs = [];
  let runnerRunning = false;
  let saveTimer = null;
  let notice = "";
  let epoch = 0;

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
    return Boolean(currentSession) && editor.text !== currentSession.lastSavedContent;
  }

  function isSaving() {
    return runnerRunning || saveJobs.length > 0;
  }

  function setFailureStatus(error) {
    if (!notice) setStatus(`save failed: ${error?.message ?? "unknown error"}`);
  }

  function applySaved(jobSession, saved, content) {
    jobSession.revision = saved?.revision ?? jobSession.revision;
    if (saved?.updatedAt !== undefined) jobSession.updatedAt = saved.updatedAt;
    jobSession.lastSavedContent = saved?.content ?? content;
    if (jobSession === currentSession) {
      jobSession.latestText = editor.text;
    }
    epoch += 1;
    if (jobSession === currentSession) {
      if (editor.text === jobSession.lastSavedContent) {
        if (!notice) setStatus("");
      } else {
        scheduleSave();
      }
    }
  }

  async function createConflictCopy(originalSession, content) {
    const originalName = originalSession.name;
    const date = now();
    let lastError = null;
    for (let attempt = 0; attempt < MAX_CONFLICT_COPY_ATTEMPTS; attempt++) {
      const copyName = conflictCopyName(originalName, date, attempt);
      try {
        const created = await requestJson("/api/notes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: copyName, content }),
        });
        const createdName = created?.name ?? copyName;
        originalSession.abandoned = true;
        epoch += 1;
        notice = `"${originalName}" changed elsewhere; your edits are in "${createdName}"`;
        setStatus(notice);
        if (currentSession === originalSession) {
          const copySession = makeSession({
            name: createdName,
            revision: created?.revision ?? null,
            updatedAt: created?.updatedAt ?? null,
            lastSavedContent: created?.content ?? content,
            latestText: editor.text,
          });
          currentSession = copySession;
          originalSession.replacement = copySession;
          if (editor.text !== copySession.lastSavedContent) scheduleSave();
          onNoteChanged();
        }
        return created;
      } catch (error) {
        lastError = error;
        if (error?.status === 409) continue;
        throw error;
      }
    }
    throw lastError ?? new Error("Could not create conflict copy");
  }

  async function runSaveJob(job) {
    let jobSession = job.session;
    let conflictRounds = 0;

    if (jobSession.abandoned) {
      const replacement = replacementOf(jobSession);
      if (replacement === currentSession) {
        jobSession = replacement;
      } else {
        return true;
      }
    }

    while (true) {
      const isCurrent = jobSession === currentSession;
      const content = isCurrent ? editor.text : job.content;
      if (isCurrent) {
        jobSession.latestText = content;
      }

      if (
        jobSession.revision !== null &&
        jobSession.lastSavedContent === content
      ) {
        if (
          jobSession === currentSession &&
          editor.text === jobSession.lastSavedContent &&
          !notice
        ) {
          setStatus("");
        }
        return true;
      }

      const revisionToSend = jobSession.revision;
      try {
        const saved = await requestJson(
          `/api/notes/${encodeURIComponent(jobSession.name)}`,
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ content, revision: revisionToSend }),
          },
        );
        applySaved(jobSession, saved, content);
        if (jobSession !== currentSession) return true;
      } catch (error) {
        if (jobSession.abandoned && !jobSession.replacement) return true;
        if (error?.status === 409 || error?.status === 404) {
          if (conflictRounds >= MAX_CONFLICT_COPY_ROUNDS) {
            setFailureStatus(error);
            return false;
          }
          conflictRounds += 1;
          const rescueContent =
            jobSession === currentSession
              ? editor.text
              : (jobSession.latestText ?? content);
          try {
            await createConflictCopy(jobSession, rescueContent);
          } catch (copyError) {
            setFailureStatus(copyError);
            return false;
          }
          const replacement = replacementOf(jobSession);
          if (replacement !== jobSession && replacement === currentSession) {
            jobSession = replacement;
            continue;
          }
          return true;
        }
        setFailureStatus(error);
        return false;
      }
    }
  }

  function startSaveRunner() {
    if (runnerRunning) return;
    runnerRunning = true;
    (async () => {
      while (saveJobs.length > 0) {
        const job = saveJobs.shift();
        let result = false;
        try {
          result = await runSaveJob(job);
        } catch {
          result = false;
        }
        job.resolve(result);
      }
      runnerRunning = false;
    })();
  }

  function saveNow() {
    if (!currentSession) return Promise.resolve(true);
    clearSaveTimer();
    const session = currentSession;
    const content = editor.text;
    session.latestText = content;

    if (!runnerRunning && content === session.lastSavedContent) {
      if (!notice) setStatus("");
      return Promise.resolve(true);
    }

    let resolveJob;
    const promise = new Promise((resolve) => {
      resolveJob = resolve;
    });
    saveJobs.push({ session, content, resolve: resolveJob });
    startSaveRunner();
    return promise;
  }

  function noteChanged() {
    if (!currentSession) return;
    currentSession.latestText = editor.text;
    if (editor.text === currentSession.lastSavedContent) return;
    scheduleSave();
  }

  function adoptNote(note) {
    clearSaveTimer();
    const content = note.content ?? editor.text;
    currentSession = makeSession({
      name: note.name,
      revision: note.revision ?? null,
      updatedAt: note.updatedAt ?? null,
      lastSavedContent: content,
      latestText: editor.text,
    });
    epoch += 1;
    notice = "";
    setStatus("");
  }

  function forgetNote() {
    clearSaveTimer();
    if (currentSession) {
      currentSession.abandoned = true;
      currentSession.replacement = null;
    }
    currentSession = null;
    epoch += 1;
    notice = "";
    setStatus("");
  }

  function noteRenamed(renamed) {
    if (!currentSession) return;
    currentSession.name = renamed?.name ?? currentSession.name;
    if (renamed?.updatedAt !== undefined) {
      currentSession.updatedAt = renamed.updatedAt;
    }
    if (renamed?.revision !== undefined) {
      currentSession.revision = renamed.revision;
    }
    epoch += 1;
    notice = "";
    setStatus("");
    onNoteChanged();
  }

  function applyReload(session, note) {
    const mode = editor.mode;
    const line = editor.line;
    const col = editor.col;
    const scrollTop = getScrollTop();
    editor.setContent(note.content ?? "");
    restoreMode(editor, mode);
    editor.setCursor(line, col);
    session.lastSavedContent = editor.text;
    session.latestText = editor.text;
    if (note.revision !== undefined) session.revision = note.revision;
    if (note.updatedAt !== undefined) session.updatedAt = note.updatedAt;
    epoch += 1;
    onReload();
    setScrollTop(scrollTop);
  }

  async function refresh() {
    if (!currentSession || isBlocked()) return false;
    if (isSaving() || editor.text !== currentSession.lastSavedContent) {
      return false;
    }
    const startSession = currentSession;
    const startEpoch = epoch;
    const name = startSession.name;
    const isCurrent = () =>
      currentSession === startSession &&
      epoch === startEpoch &&
      !isSaving() &&
      editor.text === startSession.lastSavedContent &&
      !isBlocked();

    let listed = [];
    try {
      const data = await requestJson("/api/notes");
      listed = Array.isArray(data?.notes) ? data.notes : [];
    } catch {
      return false;
    }
    if (!isCurrent()) return false;
    const entry = listed.find((note) => note?.name === name);
    if (!entry || entry.updatedAt === startSession.updatedAt) return false;

    let note;
    try {
      note = await requestJson(`/api/notes/${encodeURIComponent(name)}`);
    } catch {
      return false;
    }
    if (!isCurrent()) return false;
    applyReload(startSession, note);
    return true;
  }

  return {
    get currentName() {
      return currentSession?.name ?? null;
    },
    get revision() {
      return currentSession?.revision ?? null;
    },
    get updatedAt() {
      return currentSession?.updatedAt ?? null;
    },
    get lastSavedContent() {
      return currentSession?.lastSavedContent ?? "";
    },
    isDirty,
    isSaving,
    noteChanged,
    saveNow,
    adoptNote,
    forgetNote,
    noteRenamed,
    refresh,
  };
}
