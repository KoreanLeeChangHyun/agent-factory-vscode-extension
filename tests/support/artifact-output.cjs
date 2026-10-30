// Browser bundles are staged outside the workspace and published as flat ZIP files.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const domains = ['output', 'media', 'diagram', 'data', 'model', 'software', 'interactive', 'evidence', 'release', 'other'];
const directoryVariables = `AF_ALIGNMENT_ARTIFACT_DIR AF_APPEARANCE_ARTIFACT_DIR AF_BROWSER_EVIDENCE_DIR
AF_HISTORY_ARTIFACT_DIR AF_HISTORY_CONTROLS_ARTIFACT_DIR AF_MODEL_SETTINGS_ARTIFACT_DIR AF_MODE_ARTIFACT_DIR
AF_PRESETS_ARTIFACT_DIR AF_REAL_ARTIFACT_DIR AF_RENDERING_ARTIFACT_DIR AF_RENDERING_FEEDBACK_ARTIFACT_DIR
AF_SHORTCUT_ARTIFACT_DIR AF_SHORTCUT_SCREENSHOTS AF_STATUS_ARTIFACT_DIR AF_TASK_ANIMATION_ARTIFACT_DIR
AF_TASK_ROW_ARTIFACT AF_TRANSCRIPT_ALIGNMENT_ARTIFACT_DIR ASTRA_STARS_EVIDENCE CHAT_PERFORMANCE_ARTIFACTS
CONDUCTOR_QUEUE_ARTIFACT_DIR CONTRACT_SCREENSHOTS CONTROL_CENTER_EVIDENCE CONTROL_DND_EVIDENCE
CONTROL_LAYOUT_EVIDENCE CONTROL_SCREENS_EVIDENCE DOMAIN_RESOLVER_ARTIFACT_DIR PANE_SPLIT_EVIDENCE
PERFORMER_DND_EVIDENCE REQUEST_VIEW_EVIDENCE TEAM_VIEW_EVIDENCE WORKER_ALIGN_EVIDENCE WORKER_CELL_EVIDENCE
WORKER_COLUMNS_EVIDENCE WORKER_COMPACT_EVIDENCE WORKER_CONTROL_EVIDENCE WORKER_COUNT_EVIDENCE
WORKER_DISPLAY_EVIDENCE WORKER_MOTION_EVIDENCE`.split(/\s+/);

function artifactRoot(value) {
  for (let p = path.resolve(value); p !== path.dirname(p); p = path.dirname(p)) {
    if (path.basename(p) === 'artifact' && path.basename(path.dirname(p)) === 'docs') return p;
  }
  // Resolve existing ancestors too, so aliases into the artifact tree cannot evade validation.
  for (let p = path.resolve(value); p !== path.dirname(p); p = path.dirname(p)) {
    if (fs.existsSync(p) && fs.realpathSync(p) !== p) return artifactRoot(fs.realpathSync(p));
  }
  return undefined;
}

function validateArtifactPath(value, file = false) {
  const absolute = path.resolve(value);
  const root = artifactRoot(value);
  if (!root) return absolute;
  if (value.split(/[\\/]/).includes('..')) throw new Error('Artifact paths cannot contain traversal');
  for (let p = absolute; p !== path.dirname(p); p = path.dirname(p)) {
    try { if (fs.lstatSync(p).isSymbolicLink()) throw new Error('Artifact paths cannot use symlinks'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const parts = path.relative(root, absolute).split(path.sep);
  if (parts.length !== (file ? 2 : 1) || !domains.includes(parts[0])) {
    throw new Error('Use docs/artifact/<fixed-domain>/<filename>; nested artifact directories are forbidden');
  }
  const directory = file ? path.dirname(absolute) : absolute;
  if (!fs.statSync(directory).isDirectory()) throw new Error('Artifact domain must already exist');
  return absolute;
}

const pack = String.raw`
import hashlib, pathlib, sys, zipfile
source, target = map(pathlib.Path, sys.argv[1:])
files = sorted(source.rglob('*'))
if any(p.is_symlink() or not (p.is_file() or p.is_dir()) for p in files):
    raise ValueError('Unsupported entry in browser evidence; staging retained')
hashes = {p.relative_to(source).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in files if p.is_file()}
created = False
try:
    with zipfile.ZipFile(target, 'x', zipfile.ZIP_DEFLATED) as archive:
        created = True
        for p in files: archive.write(p, p.relative_to(source).as_posix())
    with zipfile.ZipFile(target) as archive:
        for name, digest in hashes.items():
            if hashlib.sha256(archive.read(name)).hexdigest() != digest: raise ValueError('Archive verification failed')
    for name, digest in hashes.items():
        if hashlib.sha256((source / name).read_bytes()).hexdigest() != digest: raise ValueError('Staging changed during publication')
except BaseException:
    if created: target.unlink()
    raise
`;

// Retention for published bundles: each topic keeps its newest few plus every bundle from the last week.
const KEEP_PER_TOPIC = 5, KEEP_DAYS = 7, BUNDLE = /^([a-zA-Z0-9][a-zA-Z0-9._-]*)__(\d{13})-[0-9a-f-]{36}\.zip$/;
function pruneBundles(directory, now = Date.now()) {
  const topics = new Map(), removed = [];
  for (const name of fs.readdirSync(directory)) {
    const match = BUNDLE.exec(name);
    if (!match || !fs.lstatSync(path.join(directory, name)).isFile()) continue;
    if (!topics.has(match[1])) topics.set(match[1], []);
    topics.get(match[1]).push({ name, at: Number(match[2]) });
  }
  for (const bundles of topics.values()) {
    bundles.sort((a, b) => b.at - a.at);
    for (const bundle of bundles.slice(KEEP_PER_TOPIC)) {
      if (now - bundle.at < KEEP_DAYS * 86400000) continue;
      fs.unlinkSync(path.join(directory, bundle.name)); removed.push(bundle.name);
    }
  }
  return removed;
}

function createArtifactOutput(workspace = path.resolve(__dirname, '../../..')) {
  const pending = new Map();
  function artifactDirectory(topic, explicit) {
    const target = explicit || path.join(workspace, 'docs/artifact/evidence');
    const directory = validateArtifactPath(target);
    if (!artifactRoot(directory)) return directory;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(topic)) throw new Error('Unsafe artifact topic');
    const key = directory + '/' + topic;
    if (!pending.has(key)) pending.set(key, { directory, topic, scratch: fs.mkdtempSync(path.join(os.tmpdir(), 'af-artifact-')) });
    return pending.get(key).scratch;
  }
  function publishArtifacts() {
    const outputs = [];
    for (const [key, item] of pending) {
      validateArtifactPath(item.directory);
      const filename = path.join(item.directory, `${item.topic}__${Date.now()}-${randomUUID()}.zip`);
      execFileSync('python3', ['-c', pack, item.scratch, filename], { stdio: ['ignore', 'pipe', 'pipe'] });
      fs.rmSync(item.scratch, { recursive: true });
      pending.delete(key);
      outputs.push(filename);
      pruneBundles(item.directory);
    }
    return outputs;
  }
  return { artifactDirectory, publishArtifacts };
}

const output = createArtifactOutput();
function prepareArtifactEnvironment(env = process.env) {
  for (const name of directoryVariables) {
    if (env[name]) env[name] = output.artifactDirectory(name.toLowerCase(), env[name]);
  }
  if (env.CONVERSATION_SCALE_OUTPUT) validateArtifactPath(env.CONVERSATION_SCALE_OUTPUT, true);
}
process.once('exit', () => {
  try {
    for (const filename of output.publishArtifacts()) console.log('Artifact bundle: ' + filename);
  } catch (error) {
    console.error('Artifact publication failed; system-temp staging retained:', error.message);
    process.exitCode = 1;
  }
});
module.exports = { ...output, createArtifactOutput, prepareArtifactEnvironment, validateArtifactPath, pruneBundles, domains };
