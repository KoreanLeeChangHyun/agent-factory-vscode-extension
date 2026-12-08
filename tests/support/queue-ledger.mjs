/**
 * An in-memory stand-in for the plugin queue ledger (unit P10, plugin/runtime/conductor/queue/sends.py) for host tests
 * whose runtime is a fake: the session controller (unit E11) records Human inputs there and sends the batches it gives.
 * It follows the plugin's rules for the cases these tests exercise: a batch is the oldest waiting inputs with the same
 * action and settings (`boundary`), an intent answer leaves alone, and a decision holds the inputs that waited when it
 * was asked; the first input recorded after it is its answer and leaves alone, `take --answer` takes them all. The
 * fake learns the decision from the run result the fake runtime returns. `queue-ledger-parity.test.mjs` checks the
 * batches against the real plugin.
 */
const SAME = ['documentContext', 'agentPermissions', 'agentModels', 'model', 'reasoningEffort'];
const SAME_FLAGS = ['fast', 'inspectionOnly', 'workIsolation', 'goalMode'];

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** The plugin's `boundary`: the index of the first input that cannot leave with the first, or -1. */
export function boundary(items) {
  if (!items.length) return -1;
  const first = items[0].execution ?? {};
  return items.findIndex((item, index) => {
    const value = item.execution ?? {};
    if (index && (value.intentAnswer || first.intentAnswer)) return true;
    return (value.businessMode === 'maestro') !== (first.businessMode === 'maestro')
      || (value.taskMode || 'direct') !== (first.taskMode || 'direct')
      || (value.deliveryId ?? null) !== (first.deliveryId ?? null)
      || SAME.some(key => canonical(value[key]) !== canonical(first[key]))
      || SAME_FLAGS.some(key => Boolean(value[key]) !== Boolean(first[key]))
      || (value.goalMode === true && value.goalObjective !== first.goalObjective);
  });
}

export function memoryLedger() {
  let seq = 0, batches = 0, promotions = 0;
  const items = [];
  const decisions = new Map();
  const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };
  const ledger = {
    items,
    /** The run of this agent ended in a decision now; inputs recorded later answer it. */
    decide(agentId) { decisions.set(agentId, seq); },
    async enqueue(agentId, input) {
      const existing = items.find(item => item.id === input.dispatchId);
      if (existing) return { ...existing, deduplicated: true };
      const item = { ...structuredClone(input), id: input.dispatchId, agentId, status: 'queued', seq: ++seq, revision: 1 };
      delete item.dispatchId;
      items.push(item);
      return item;
    },
    async take(agentId, answer = false) {
      // A promoted input (`promote`, the Human's "send now") waits ahead of the others, the latest promotion first.
      const queued = items.filter(item => item.agentId === agentId && item.status === 'queued')
        .sort((a, b) => (b.promoted ?? 0) - (a.promoted ?? 0) || a.seq - b.seq);
      let batch;
      if (decisions.has(agentId) && !answer) {
        const answers = queued.filter(item => item.seq > decisions.get(agentId));
        if (!queued.length) batch = [];
        else if (!answers.length) return { agentId, dispatchId: null, hold: 'decision_pending', items: [] };
        else batch = [answers[0]];
      } else {
        const end = boundary(queued);
        batch = end < 0 ? queued : queued.slice(0, end);
      }
      if (!batch.length) return { agentId, dispatchId: null, hold: null, items: [] };
      decisions.delete(agentId);
      const dispatchId = `dispatch-queue-${++batches}`;
      for (const item of batch) Object.assign(item, { status: 'dispatching', dispatchId, revision: item.revision + 1 });
      return { agentId, dispatchId, hold: null, items: batch.map(item => ({ ...item })), recovered: false };
    },
    /** `enqueue-take`: records the inputs (once each, in order) and takes the next batch, as one plugin call. */
    async enqueueTake(agentId, inputs, answer = false) {
      ledger.enqueueTakes = (ledger.enqueueTakes ?? 0) + 1;
      for (const input of inputs) await ledger.enqueue(agentId, input);
      return ledger.take(agentId, answer);
    },
    async withdraw(agentId, itemId) {
      const item = items.find(value => value.agentId === agentId && (value.id === itemId || value.messageId === itemId));
      if (!item) refuse('queue_item_missing', 'no such input');
      if (item.status === 'dispatching') refuse('queue_item_dispatching', 'the input already left with a batch');
      if (item.status === 'started') refuse('queue_item_started', 'a run took the input');
      if (item.status === 'withdrawn') refuse('queue_item_withdrawn', 'the input was already withdrawn');
      Object.assign(item, { status: 'withdrawn', revision: item.revision + 1 });
      return { ...item };
    },
    async promote(agentId, itemId) {
      const item = items.find(value => value.agentId === agentId && (value.id === itemId || value.messageId === itemId));
      if (!item) refuse('queue_item_missing', 'no such input');
      if (item.status !== 'queued') refuse(item.status === 'failed' ? 'queue_item_failed' : `queue_item_${item.status}`, 'the input no longer waits');
      Object.assign(item, { promoted: ++promotions, revision: item.revision + 1 });
      return { ...item };
    },
    async startFailed(agentId, dispatchId, code, message) {
      for (const item of items) if (item.agentId === agentId && item.dispatchId === dispatchId && item.status === 'dispatching') {
        Object.assign(item, { status: 'failed', error: { code, message }, revision: item.revision + 1 });
      }
    }
  };
  return ledger;
}

/** Gives a fake runtime a ledger that learns decisions from the run results the fake returns. */
export function withLedger(runtime, ledger = memoryLedger()) {
  const result = runtime.result;
  runtime.queueLedger = ledger;
  if (result) runtime.result = async function (agentId, runId, ...rest) {
    const value = await result.call(this, agentId, runId, ...rest);
    if (value?.status === 'needs-human-decision') ledger.decide(agentId);
    return value;
  };
  return runtime;
}
