export function sceneOf(board) {
  return { elements: board.elements ?? [], files: board.files ?? {}, selectedIds: board.selectedIds ?? [] };
}
const equal = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  // Native optional fields (e.g. customData: undefined) disappear over JSON.
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  const keys = Object.keys(a);
  if (keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k))) return keys.every(k => equal(a[k], b[k]));
  return keys.every(k => equal(a[k], b[k])) && Object.keys(b).every(k => b[k] === undefined || Object.hasOwn(a, k));
};
export function mergeScenes(base, local, remote) {
  const conflicts = [];
  function mergeMap(before, mine, theirs, label) {
    const result = {};
    for (const id of new Set([...Object.keys(theirs), ...Object.keys(mine), ...Object.keys(before)])) {
      const a = before[id], b = mine[id], c = theirs[id];
      if (equal(a, b)) { if (c !== undefined) result[id] = c; }
      else if (equal(a, c) || equal(b, c)) { if (b !== undefined) result[id] = b; }
      else conflicts.push(`${label}:${id}`);
    }
    return result;
  }
  const byId = es => Object.fromEntries(es.map(e => [e.id, e]));
  const elements = Object.values(mergeMap(byId(base.elements), byId(local.elements), byId(remote.elements), 'element'));
  // Excalidraw stores z-order twice: array order and fractional indices. Merging maps
  // must not let the remote insertion order silently undo a local bring-to-front.
  if (elements.every(e => typeof e.index === 'string' && e.index.length)) {
    elements.sort((a, b) => a.index < b.index ? -1 : a.index > b.index ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  } else {
    // Legacy scenes without indices: preserve the one side that reordered common
    // existing IDs; incompatible concurrent reorders require explicit resolution.
    const common = new Set(base.elements.map(e => e.id).filter(id => local.elements.some(e => e.id === id) && remote.elements.some(e => e.id === id)));
    const order = es => es.map(e => e.id).filter(id => common.has(id));
    const before = order(base.elements), mine = order(local.elements), theirs = order(remote.elements);
    const mineMoved = !equal(before, mine), theirsMoved = !equal(before, theirs);
    if (mineMoved && theirsMoved && !equal(mine, theirs)) conflicts.push('order:elements');
    const preferred = mineMoved ? local.elements : remote.elements;
    const rank = new Map([...preferred, ...elements].map(e => e.id).filter((id, i, ids) => ids.indexOf(id) === i).map((id, i) => [id, i]));
    elements.sort((a, b) => rank.get(a.id) - rank.get(b.id));
  }
  const files = mergeMap(base.files, local.files, remote.files, 'file');
  // Bindings are graph edges. Editing a label/arrow while deleting its target is a conflict too.
  const live = new Map(elements.filter(e => !e.isDeleted).map(e => [e.id, e]));
  for (const e of live.values()) {
    for (const id of [e.containerId, e.frameId, e.startBinding?.elementId, e.endBinding?.elementId, ...(e.boundElements ?? []).map(b => b.id)]) {
      if (id && !live.has(id)) conflicts.push(`binding:${e.id}:${id}`);
    }
  }
  if (conflicts.length) {
    const error = new Error(`同一对象被同时修改：${conflicts.slice(0, 5).join(', ')}`);
    error.code = 'conflict'; throw error;
  }
  return { elements, files, selectedIds: local.selectedIds.filter(id => live.has(id)) };
}

// Selection is published for the agent but belongs to each editor. An unchanged
// local selection is not a write, including when recovering a previous session.
function mergeIntoEditor(baseline, draft, incoming) {
  const merged = mergeScenes(baseline, draft, incoming);
  if (equal(baseline.selectedIds, draft.selectedIds)) incoming.selectedIds = merged.selectedIds;
  return merged;
}

/** One owner per mounted session whiteboard. Writes serialize, and never overwrite a stale revision. */
export class BoardSync {
  constructor({ read, write, onScene, onStatus = () => {}, recovery, normalize = scene => scene, busy = () => false }) {
    Object.assign(this, { read, write, onScene, onStatus, recovery, normalize, busy });
    this.base = null; this.baseScene = null; this.local = null; this.disposed = false; this.paused = false;
    this.uncertainWrite = null; this.pendingReply = null; this.rejected = false; this.reloading = false;
  }
  get dirty() { return this.base && !equal(this.baseScene, this.local); }
  async start() {
    const remote = await this.read();
    if (this.disposed) return;
    this.base = remote; this.baseScene = this.normalize(sceneOf(remote)); this.local = this.baseScene;
    let recovered;
    try { recovered = this.recovery?.load(); } catch { /* Recovery storage may be disabled. */ }
    if (recovered) {
      try {
        // A draft already shown as conflicted must not be silently rebased on
        // the latest server state just because the user closed the tab again.
        if (recovered.paused) throw new Error('Unresolved local conflict');
        const previous = this.normalize(sceneOf(recovered.base));
        const submitted = this.confirmedSubmission(remote, recovered.uncertainWrite);
        this.local = mergeIntoEditor(submitted ?? previous, this.normalize(recovered.local), this.baseScene);
      }
      catch {
        this.local = recovered.local; this.paused = true;
        this.onStatus('conflict', '检测到未保存的本地修改；请先下载源文件备份，再决定是否加载服务器版本。');
      }
    }
    this.onScene(this.local, { initial: true });
    if (!this.paused) this.onStatus(this.dirty ? 'dirty' : 'saved');
  }
  observe(scene) {
    if (this.disposed || !this.base || equal(scene, this.local)) return;
    if (this.rejected && (!equal(scene.elements, this.local.elements) || !equal(scene.files, this.local.files))) this.rejected = false;
    this.local = structuredClone(scene);
    this.backup();
    if (!this.paused && !this.rejected) this.onStatus(this.dirty ? 'dirty' : 'saved');
  }
  backup() {
    // An uninitialized owner must not clear a previous owner's unsynced draft.
    if (!this.base || !this.baseScene || !this.local) return;
    try {
      if (this.dirty || this.uncertainWrite || this.paused) this.recovery?.save({ base: { ...this.base, ...this.baseScene }, local: this.local, uncertainWrite: this.uncertainWrite, paused: this.paused });
      else this.recovery?.clear();
    } catch { this.onStatus('warning', '浏览器本地备份不可用，请及时导出源文件；服务器保存仍会重试。'); }
  }
  confirmedSubmission(remote, attempt) {
    // A lost acknowledgement is not another editor's conflicting change. Only
    // recognize an exact next-revision snapshot; otherwise use normal CAS/merge.
    if (!attempt || remote.revision !== attempt.revision + 1) return null;
    const submitted = this.normalize(attempt.scene);
    return equal(submitted, this.normalize(sceneOf(remote))) ? submitted : null;
  }
  integrate(remote, baseline = this.baseScene) {
    const wire = sceneOf(remote);
    // The echo only advances bookkeeping. Never run our own native snapshot
    // through restoreElements; it can add defaults or drop unfinished objects.
    if (equal(baseline, wire)) {
      this.uncertainWrite = null;
      this.base = remote; this.baseScene = baseline; this.backup();
      return;
    }
    if (this.busy()) {
      // The poll/save may predate a drag. Merge against the final native scene,
      // never replace the objects under a live gesture or text editor.
      this.pendingReply = { remote, baseline };
      return;
    }
    this.uncertainWrite = null;
    const incoming = this.normalize(wire);
    // A later AI patch may also contain unmodified raw native elements. Use
    // their existing representation, not defaults injected by the importer.
    const original = new Map(baseline.elements.map(e => [e.id, e]));
    const unchanged = new Set(wire.elements.filter(e => equal(original.get(e.id), e)).map(e => e.id));
    incoming.elements = incoming.elements.map(e => unchanged.has(e.id) ? original.get(e.id) : e);
    const merged = mergeIntoEditor(baseline, this.local, incoming);
    const changed = !equal(this.local, merged);
    this.base = remote; this.baseScene = incoming; this.local = merged;
    this.backup();
    if (changed) this.onScene(merged, { initial: false });
  }
  tick({ retry = false } = {}) {
    if (this.disposed || this.paused || this.reloading || !this.base || this.busy() || (this.rejected && !retry)) return Promise.resolve();
    if (this.inflight) return this.inflight;
    this.rejected = false;
    this.inflight = this.run().finally(() => { this.inflight = null; });
    return this.inflight;
  }
  async run() {
    try {
      if (this.pendingReply) {
        const { remote, baseline } = this.pendingReply;
        this.pendingReply = null;
        this.integrate(remote, baseline);
        this.onStatus(this.dirty ? 'dirty' : 'saved');
        return;
      }
      if (this.uncertainWrite) {
        // Check the server before retrying an operation whose commit is unknown.
        const remote = await this.read();
        if (this.disposed) return;
        const baseline = this.confirmedSubmission(remote, this.uncertainWrite) ? this.uncertainWrite.scene : this.baseScene;
        this.integrate(remote, baseline);
        if (this.pendingReply || this.busy()) return;
      }
      if (this.dirty) {
        this.onStatus('saving');
        const submitted = structuredClone(this.local);
        this.uncertainWrite = { revision: this.base.revision, scene: submitted };
        this.backup();
        const remote = await this.write(this.base.revision, submitted);
        if (this.disposed) return;
        // Edits made during an in-flight save are based on the submitted scene,
        // not the old server baseline. They must remain dirty, not conflict with our own save.
        this.integrate(remote, submitted);
      } else {
        const remote = await this.read();
        if (this.disposed) return;
        if (remote.revision !== this.base.revision) this.integrate(remote);
      }
      if (!this.pendingReply) this.onStatus(this.dirty ? 'dirty' : 'saved');
    } catch (error) {
      if (this.disposed) return;
      const remote = error.board ?? error.details?.board;
      if (remote) {
        this.uncertainWrite = null; // A correlated CAS rejection did not commit.
        try {
          this.integrate(remote);
          this.onStatus('dirty'); // Re-evaluate and write on next tick, not a blind stale retry.
          return;
        } catch (mergeError) { error = mergeError; }
      }
      if (error.code === 'whiteboard/validation' || error.code === 'validation') {
        const attempted = this.uncertainWrite?.scene;
        this.uncertainWrite = null; this.backup();
        if (attempted && (!equal(attempted.elements, this.local.elements) || !equal(attempted.files, this.local.files))) return;
        this.rejected = true;
        const reason = /^(Restoring a deleted element|Element identity)/.test(error.message) ? '有图形的版本与已保存记录不符。' : `${error.message}。`;
        this.onStatus('rejected', `${reason}草稿已保留，请修改后重试，或先导出源文件。`);
      } else if (error.code === 'conflict' || error.code === 'whiteboard/conflict') {
        this.paused = true; this.backup(); this.onStatus('conflict', '同一处内容有不同修改，同步已暂停。请先导出草稿，再决定是否加载服务器版本。');
      } else {
        if (error.code === 'whiteboard/request-failed') this.uncertainWrite = null;
        this.backup();
        this.onStatus('offline', error.message ?? '保存失败；保留本地修改，自动重试。');
      }
    }
  }
  async discardLocalAndReload() {
    if (this.reloading || this.disposed) return;
    const confirmed = this.local;
    this.reloading = true;
    try {
      if (this.inflight) await this.inflight;
      const remote = await this.read();
      if (this.disposed) return;
      if (this.busy() || this.local !== confirmed) throw new Error('检测到新的编辑，已保留草稿，未加载服务器版本。');
      const scene = this.normalize(sceneOf(remote));
      this.base = remote; this.baseScene = scene; this.local = scene; this.paused = false; this.uncertainWrite = null;
      this.pendingReply = null; this.rejected = false;
      this.backup(); this.onScene(this.local, { initial: true }); this.onStatus('saved');
    } finally { this.reloading = false; }
  }
  dispose() { this.backup(); this.disposed = true; }
}
